// Gestor de celulares conectados a WhatsApp (Baileys, multi-dispositivo: el celular queda como "dispositivo vinculado").
import makeWASocket, {
  useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion, downloadMediaMessage,
  getContentType, normalizeMessageContent, BufferJSON, jidNormalizedUser, Browsers, generateMessageIDV2,
} from 'baileys';
import { EventEmitter } from 'events';
import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import db, { q, DATA_DIR } from './db.js';
import { toVoiceNote, toMp3, durationOf } from './media.js';
import { agenteDe } from './agentes.js';
import { subirFotoMarket } from './ruthina-sync.js';

const logger = pino({ level: process.env.WA_LOG_LEVEL || 'warn' });
const MAX_EAGER_BYTES = 16 * 1024 * 1024; // descarga automática de media hasta 16 MB

const EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'application/pdf': 'pdf',
};
const extFor = (mime, fileName) => {
  if (fileName && path.extname(fileName)) return path.extname(fileName).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const base = (mime || '').split(';')[0].trim();
  return EXT[base] || base.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
};

const toNum = (t) => {
  if (t == null) return Math.floor(Date.now() / 1000);
  if (typeof t === 'object') return t.toNumber ? t.toNumber() : Number(t.low || 0);
  return Number(t);
};

const PREVIEW = {
  image: '📷 Foto', video: '🎥 Video', audio: '🎤 Audio', document: '📄 Documento',
  sticker: '💟 Sticker', location: '📍 Ubicación', contact: '👤 Contacto', other: 'Mensaje',
};

function parseContent(message) {
  const content = normalizeMessageContent(message);
  const kind = getContentType(content);
  if (!content || !kind) return null;
  const m = content[kind];
  switch (kind) {
    case 'conversation': return { type: 'text', text: m };
    case 'extendedTextMessage': return { type: 'text', text: m.text };
    case 'imageMessage': return { type: 'image', text: m.caption, mime: m.mimetype, size: toNum(m.fileLength) };
    case 'videoMessage': return { type: 'video', text: m.caption, mime: m.mimetype, seconds: m.seconds, size: toNum(m.fileLength) };
    case 'audioMessage': return { type: 'audio', mime: m.mimetype, seconds: m.seconds, ptt: m.ptt ? 1 : 0, size: toNum(m.fileLength) };
    case 'documentMessage': return { type: 'document', text: m.caption, mime: m.mimetype, fileName: m.fileName || m.title, size: toNum(m.fileLength) };
    case 'stickerMessage': return { type: 'sticker', mime: m.mimetype || 'image/webp', size: toNum(m.fileLength) };
    case 'locationMessage':
    case 'liveLocationMessage':
      return { type: 'location', text: `https://maps.google.com/?q=${m.degreesLatitude},${m.degreesLongitude}${m.name ? ' — ' + m.name : ''}` };
    case 'contactMessage': return { type: 'contact', text: m.displayName };
    case 'contactsArrayMessage': return { type: 'contact', text: (m.contacts || []).map(c => c.displayName).join(', ') };
    case 'pollCreationMessage':
    case 'pollCreationMessageV3': return { type: 'text', text: '📊 Encuesta: ' + (m.name || '') };
    case 'buttonsResponseMessage': return { type: 'text', text: m.selectedDisplayText };
    case 'listResponseMessage': return { type: 'text', text: m.title };
    case 'templateButtonReplyMessage': return { type: 'text', text: m.selectedDisplayText };
    // Cosas internas que no son mensajes para mostrar
    case 'protocolMessage': case 'reactionMessage': case 'senderKeyDistributionMessage':
    case 'messageContextInfo': case 'pollUpdateMessage': case 'keepInChatMessage': case 'encReactionMessage':
      return null;
    default: return { type: 'other', text: '[' + kind.replace('Message', '') + ']' };
  }
}

// ---------- Versión de WhatsApp Web ----------
// WhatsApp rechaza (error 405) las versiones viejas de WhatsApp Web. La que trae Baileys de fábrica, y la que publica
// en GitHub, a veces quedan atrás (pasó el 1/12/2026: todos los celulares quedaron en "Conectando…").
// Por eso: primero la versión real de web.whatsapp.com, después la de Baileys, y si ninguna responde, la última que anduvo.
// Todo con tiempo límite: antes, si GitHub no respondía, el celular quedaba "Conectando…" para siempre.
const VERSION_RESPALDO = [2, 3000, 1056491763];   // aceptada por WhatsApp en diciembre 2026 (la de Baileys 7.1.0)
let versionOk = null, versionAt = 0;
const conLimite = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
async function versionWA(forzar = false) {
  if (!forzar && versionOk && Date.now() - versionAt < 6 * 3600 * 1000) return versionOk;
  for (const [nombre, f] of [['web.whatsapp.com', fetchLatestWaWebVersion], ['Baileys', fetchLatestBaileysVersion]]) {
    const r = await conLimite(f({ signal: AbortSignal.timeout(8000) }).catch(() => null), 10000);
    if (r?.isLatest && Array.isArray(r.version)) {
      if (versionOk?.join('.') !== r.version.join('.')) console.log(`📶 WhatsApp Web ${r.version.join('.')} (de ${nombre})`);
      versionOk = r.version; versionAt = Date.now();
      try { q.setSetting.run('wa_version', JSON.stringify(r.version)); } catch {}
      return versionOk;
    }
    console.warn(`📶 No pude leer la versión de WhatsApp Web de ${nombre}:`, String(r?.error?.message || r?.error || 'sin respuesta'));
  }
  if (process.env.WA_VERSION) return process.env.WA_VERSION.split(/[.,]/).map(Number);
  if (versionOk) return versionOk;
  try { const g = JSON.parse(q.getSetting.get('wa_version')?.value || 'null'); if (Array.isArray(g) && g[2] >= VERSION_RESPALDO[2]) return (versionOk = g); } catch {}
  // Nunca la de fábrica de esta versión de Baileys (2.3000.1043857760): WhatsApp la rechaza desde el 1/12/2026
  return VERSION_RESPALDO;
}
const CONECTANDO_MAX = 90 * 1000;   // si en 90 s no conecta ni muestra QR, se corta y se vuelve a intentar

// Qué significa cada corte de WhatsApp (se muestra en Celulares para saber por qué se desconecta)
export const MOTIVOS = {
  401: 'WhatsApp desvinculó este dispositivo: lo sacaron desde el celular, se pasó el límite de 4 dispositivos vinculados (ojo con Kommo, WhatsApp Web, etc.), se reconectó Kommo por API (eso desvincula todo) o pasó mucho tiempo sin abrir WhatsApp en el celular',
  403: 'WhatsApp bloqueó este número',
  405: 'WhatsApp no aceptó la versión de la conexión (se corrige solo)',
  408: 'Sin respuesta de WhatsApp (internet / servidor de WhatsApp)',
  411: 'Problema de sincronización con el celular',
  428: 'WhatsApp cerró la conexión (normal de vez en cuando)',
  440: 'Este mismo WhatsApp se abrió en otro lado con la misma vinculación (otro servidor o copia del ARM)',
  500: 'La vinculación quedó dañada: hay que volver a vincular',
  503: 'WhatsApp no está disponible en este momento',
  515: 'Reinicio pedido por WhatsApp (normal)',
};
const CORTES_NORMALES = new Set([428, 515, 408]);

class WAManager extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map();   // id -> { sock, status, qr, pairingCode, qrCount, stopping }
    this.groupNames = new Map(); // `${sid}|${jid}` -> asunto del grupo
    this.downloads = new Map();  // descargas de media en curso
    this.skipDownload = new Set();
    this.botIds = new Set();     // ids de mensajes que mandó ARA
  }

  // Otros canales (Instagram y Facebook, ver social.js) se enchufan acá: el resto del ARM los usa como un celular más
  registrarCanal(prefijo, h) { (this.canales ||= new Map()).set(prefijo, h); }
  canal(id) { if (this.canales) for (const [p, h] of this.canales) if (String(id || '').startsWith(p)) return h; return null; }

  state(id) {
    const ch = this.canal(id); if (ch) return ch.state(id);
    const s = this.sessions.get(id);
    const row = q.getSession.get(id);
    const sordo = this.sordos?.get(id) || null;
    return {
      id, name: row?.name, phone: row?.phone,
      status: s?.status || 'idle', qr: s?.qr || null, pairingCode: s?.pairingCode || null,
      sordo: s?.status === 'open' && sordo ? sordo : null,   // conectado pero no le llegan los mensajes: hay que volver a vincularlo
      ...this.diagnostico(id),
    };
  }

  // Por qué se corta: últimos cortes, cuántos en la última hora y mensajes que llegaron pero no se pudieron leer
  registrarCorte(id, code) {
    (this.cortes ||= new Map());
    const l = (this.cortes.get(id) || []).filter(c => Date.now() - c.at < 24 * 3600 * 1000);
    l.push({ code: code ?? null, at: Date.now() }); this.cortes.set(id, l.slice(-50));
  }
  diagnostico(id) {
    const l = this.cortes?.get(id) || [], hora = Date.now() - 3600 * 1000;
    const u = l[l.length - 1] || null;
    // Solo cuentan los que siguen sin leerse después de 3 minutos (WhatsApp reintenta y muchos se recuperan solos)
    const nd = (this.noDescifrados?.get(id) || []).filter(x => x.at > hora && Date.now() - x.at > 3 * 60 * 1000);
    const ok = (this.descifrados?.get(id) || []).filter(t => t > hora).length;
    const remitentes = new Set(nd.map(x => x.jid)).size;
    // Algunos mensajes sin poder leer son normales (un contacto con la sesión rota, otro dispositivo): está dañada
    // solo si son muchos, de varias personas distintas, y entra bastante menos legible que ilegible
    const danada = nd.length >= 8 && remitentes >= 4 && nd.length > ok * 2;
    const raros = l.filter(c => c.at > hora && !CORTES_NORMALES.has(c.code));
    // Último mensaje que le entró (de cualquiera): si hace mucho y figura conectado, puede estar "sordo"
    const ultEnt = q.getSetting ? (db.prepare('SELECT MAX(ts) AS ts FROM messages WHERE session_id = ? AND from_me = 0').get(id)?.ts || 0) : 0;
    const horasSin = ultEnt ? Math.floor((Date.now() / 1000 - ultEnt) / 3600) : null;
    let aviso = null;
    if (danada) aviso = `Llegaron ${nd.length} mensajes en la última hora que no se pudieron leer: la vinculación está dañada, hay que volver a vincular.`;
    else if (u && u.code === 440 && l.filter(c => c.code === 440 && c.at > hora).length >= 2) aviso = MOTIVOS[440] + '. Si este número está vinculado en otro servidor o app con la misma sesión, cerralo ahí.';
    else if (this.sessions.get(id)?.status === 'open' && horasSin !== null && horasSin >= 12)
      aviso = `No le entra ningún mensaje desde hace ${horasSin >= 48 ? Math.floor(horasSin / 24) + ' días' : horasSin + ' h'}. Si en el celular sí hay mensajes nuevos, tocá Volver a vincular.`;
    else if (raros.length >= 3) aviso = `Se cortó ${raros.length} veces en la última hora. Último motivo: ${MOTIVOS[u?.code] || 'código ' + (u?.code ?? 'desconocido')}.`;
    return {
      ultimoCorte: u ? { code: u.code, at: u.at, motivo: MOTIVOS[u.code] || (u.code ? 'Código ' + u.code : 'Se cortó la conexión') } : null,
      cortesHora: l.filter(c => c.at > hora).length, noDescifrados: nd.length, legibles: ok, danada, aviso, ultimoEntrante: ultEnt ? ultEnt * 1000 : null,
    };
  }
  list() { return q.listSessions.all().map(r => this.state(r.id)); }
  emitState(id) { this.emit('session', this.state(id)); }

  // Saca de la bandeja los chats que solo tienen mensajes de control del Vigilante (y arregla la vista previa de los demás)
  limpiarControles() {
    const ctl = "text LIKE '👁️ Control automático del ARM%'";
    const chats = db.prepare(`SELECT session_id, jid FROM chats WHERE last_preview LIKE '👁️ Control automático del ARM%'`).all();
    let borrados = 0, arreglados = 0;
    for (const c of chats) {
      const ult = db.prepare(`SELECT ts, type, text, from_me FROM messages WHERE session_id = ? AND jid = ? AND NOT (${ctl}) ORDER BY ts DESC LIMIT 1`).get(c.session_id, c.jid);
      if (!ult) { db.prepare('DELETE FROM chats WHERE session_id = ? AND jid = ?').run(c.session_id, c.jid); borrados++; continue; }
      db.prepare('UPDATE chats SET last_ts = ?, last_preview = ?, last_from_me = ?, unread = 0 WHERE session_id = ? AND jid = ?')
        .run(ult.ts, String(ult.type === 'text' ? ult.text || '' : PREVIEW[ult.type] || '').slice(0, 120), ult.from_me, c.session_id, c.jid);
      arreglados++;
    }
    if (borrados || arreglados) console.log(`👁️ Bandeja: saqué ${borrados} chat(s) de control y arreglé ${arreglados}`);
  }

  async startAll() {
    try { this.limpiarControles(); } catch (e) { console.error('limpiarControles', e.message); }
    try { const n = q.limpiarLeidos.run().changes; if (n) console.log(`👁️ ${n} chat(s) marcados como leídos (ya estaban leídos en el celular)`); } catch (e) { console.error('limpiarLeidos', e.message); }
    for (const r of q.listSessions.all()) {
      // Solo reconecta automáticamente los que ya estaban vinculados
      if (fs.existsSync(path.join(DATA_DIR, 'auth', r.id, 'creds.json'))) this.start(r.id).catch(e => logger.error(e));
    }
  }

  add(name) {
    const id = 's' + randomBytes(4).toString('hex');
    q.addSession.run(id, name || 'Celular', Date.now());
    return id;
  }

  async start(id, { pairPhone } = {}) {
    if (this.canal(id)) throw new Error('Las cuentas de Instagram y Facebook se reconectan desde Celulares → Redes sociales');
    const old = this.sessions.get(id);
    if (old?.sock && ['connecting', 'qr', 'open'].includes(old.status)) {
      // Un "Conectando…" trabado (más de 90 s) no frena: se corta y se arranca de nuevo
      const trabado = old.status === 'connecting' && Date.now() - (old.desde || 0) > CONECTANDO_MAX;
      if (!pairPhone && !trabado) return;
      old.stopping = true; try { old.sock.end(undefined); } catch {}
    }
    if (this.arrancando?.has(id)) return;      // ya hay un arranque en curso para este celular
    (this.arrancando ||= new Set()).add(id);
    try { return await this._start(id, { pairPhone, fallos: old?.fallos || 0, versionVieja: old?.versionVieja }); }
    finally { this.arrancando.delete(id); }
  }

  async _start(id, { pairPhone, fallos = 0, versionVieja = false } = {}) {
    const authDir = path.join(DATA_DIR, 'auth', id);
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const version = await versionWA(versionVieja);

    const sock = makeWASocket({
      version, auth: state, logger,
      browser: Browsers.windows('Chrome'),
      markOnlineOnConnect: false,   // así el celular sigue recibiendo notificaciones
      syncFullHistory: false,
      getMessage: async (key) => {
        const row = q.getMsg.get(id, key.id);
        if (!row?.raw) return undefined;
        try { return JSON.parse(row.raw, BufferJSON.reviver).message || undefined; } catch { return undefined; }
      },
    });

    const s = { sock, status: 'connecting', qr: null, pairingCode: null, qrCount: 0, stopping: false, pairPhone, desde: Date.now(), fallos };
    this.sessions.set(id, s);
    this.emitState(id);
    // Vigía: si no conecta ni pide QR en 90 s, se corta y se reintenta (antes quedaba "Conectando…" para siempre)
    s.vigia = setTimeout(() => {
      if (this.sessions.get(id) !== s || s.stopping || s.status === 'open' || s.status === 'qr') return;
      console.warn(`📶 ${q.getSession.get(id)?.name || id}: 90 s sin conectar, reintento`);
      s.stopping = true; try { sock.end(undefined); } catch {}
      s.status = 'reconnecting'; s.fallos++;
      this.start(id).catch(e => logger.error(e));
    }, CONECTANDO_MAX);

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (u) => {
      if (s.stopping) return;
      if (u.qr) {
        s.qrCount++;
        if (s.qrCount > 6 && !state.creds.registered) {
          // Nadie escaneó: frenamos para no quedar en loop. Se reintenta desde el panel.
          s.stopping = true; s.status = 'idle'; s.qr = null; s.pairingCode = null;
          try { sock.end(undefined); } catch {}
          return this.emitState(id);
        }
        s.status = 'qr';
        s.qr = await QRCode.toDataURL(u.qr, { margin: 1, width: 300 });
        if (s.pairPhone && !s.pairingCode) {
          try { s.pairingCode = await sock.requestPairingCode(s.pairPhone.replace(/\D/g, '')); }
          catch (e) { logger.warn(e, 'pairing code'); }
        }
        this.emitState(id);
      }
      if (u.connection === 'open') {
        clearTimeout(s.vigia); s.fallos = 0; s.versionVieja = false;
        s.status = 'open'; s.qr = null; s.pairingCode = null; s.qrCount = 0; s.pairPhone = null;
        const phone = sock.user?.id ? jidNormalizedUser(sock.user.id).split('@')[0] : null;
        if (phone) q.setSessionPhone.run(phone, id);
        this.emitState(id);
        this.loadGroups(id, sock).catch(() => {});
        // Pedirle al celular el estado de sus chats (leídos/no leídos marcados en el teléfono)
        setTimeout(() => sock.resyncAppState?.(['regular_high', 'regular_low', 'regular'], false).catch(() => {}), 15000);
      }
      if (u.connection === 'close') {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        s.qr = null; s.pairingCode = null;
        clearTimeout(s.vigia);
        this.registrarCorte(id, code);
        if (code === 403) {
          s.status = 'logged_out';
          console.error(`⛔ ${q.getSession.get(id)?.name || id}: WhatsApp bloqueó este número (403)`);
          return this.emitState(id);
        }
        // 440: la misma vinculación está abierta en otro lado. Si se reconecta enseguida, los dos se patean entre sí
        // sin parar (eso se ve como "se desconecta solo"). Se espera más y, si sigue, se frena.
        if (code === 440) {
          const n440 = (this.cortes.get(id) || []).filter(c => c.code === 440 && Date.now() - c.at < 15 * 60 * 1000).length;
          if (n440 >= 4) {
            s.status = 'idle'; s.stopping = true;
            console.error(`⚠️ ${q.getSession.get(id)?.name || id}: ${MOTIVOS[440]}. Lo frené para que no se peleen; reconectalo desde Celulares cuando cierres la otra.`);
            return this.emitState(id);
          }
        }
        if (code === DisconnectReason.loggedOut) {
          s.status = 'logged_out';
          fs.rmSync(authDir, { recursive: true, force: true });
          this.emitState(id);
        } else {
          s.status = 'connecting'; s.desde = Date.now();
          this.emitState(id);
          // 405 = WhatsApp no acepta esta versión de WhatsApp Web: la próxima vez se busca la versión nueva sí o sí
          if (code === 405) s.versionVieja = true;
          s.fallos = (s.fallos || 0) + 1;
          console.warn(`📶 ${q.getSession.get(id)?.name || id}: se cortó (código ${code ?? '—'}), reintento ${s.fallos}`);
          // Reintentos cada vez más espaciados (3 s, 6 s, 12 s… hasta 2 min) para no parecer un robot desesperado
          const delay = code === DisconnectReason.restartRequired ? 500 : code === 440 ? 60000 : Math.min(120000, 3000 * 2 ** Math.min(s.fallos - 1, 6));
          setTimeout(() => { if (this.sessions.get(id) === s && !s.stopping) { s.status = 'reconnecting'; this.start(id).catch(e => logger.error(e)); } }, delay);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const m of messages) {
        try { await this.saveMessage(id, sock, m, { live: true, notify: type === 'notify' }); }
        catch (e) { logger.error(e, 'saveMessage'); }
      }
    });

    sock.ev.on('messaging-history.set', async ({ contacts, messages, chats }) => {
      for (const c of contacts || []) this.saveContact(id, c);
      for (const m of messages || []) {
        try { await this.saveMessage(id, sock, m, { live: false }); } catch {}
      }
      // El historial trae cuántos no leídos tiene cada chat EN EL CELULAR: el CRM queda igual (0 = leído en el celular)
      for (const c of chats || []) {
        if (!c?.id || typeof c.unreadCount !== 'number') continue;
        const jid = await this.resolveJid(sock, c.id);
        const n = Math.max(0, c.unreadCount);
        if (!q.getChat.get(id, jid)) {
          if (!n) continue;
          q.upsertChat.run({ session_id: id, jid, name: null, is_group: jid.endsWith('@g.us') ? 1 : 0, last_ts: 0, last_preview: null, last_from_me: 0, unread: 0 });
        }
        q.setUnread.run(n, id, jid);
      }
      q.limpiarLeidos.run();
      this.emit('refresh', { sessionId: id });
    });

    sock.ev.on('contacts.upsert', (cs) => cs.forEach(c => this.saveContact(id, c)));
    sock.ev.on('contacts.update', (cs) => cs.forEach(c => this.saveContact(id, c)));

    sock.ev.on('messages.update', (ups) => {
      for (const { key, update } of ups) {
        if (update?.status != null) {
          this.ponerEstado(id, key.id, toNum(update.status));
          // Mensaje del cliente marcado como leído (status 4) = lo leyeron en el celular: se marca leído también en el CRM
          if (update.status >= 4 && !key.fromMe) {
            const row = q.getMsg.get(id, key.id);
            if (row?.jid) this.leidoEnCelular(id, row.jid);
          }
        }
      }
    });
    // Otra forma en que WhatsApp avisa entregado/leído (recibos con fecha de entrega o de lectura)
    sock.ev.on('message-receipt.update', (ups) => {
      for (const { key, receipt } of ups || []) {
        const st = receipt?.readTimestamp || receipt?.playedTimestamp ? 4 : receipt?.receiptTimestamp ? 3 : 0;
        if (st && key?.id) this.ponerEstado(id, key.id, st);
      }
    });
    // Chat leído en el celular (WhatsApp sincroniza unreadCount = 0 a los dispositivos vinculados)
    sock.ev.on('chats.update', async (ups) => {
      for (const c of ups || []) {
        if (c?.id && c.unreadCount === 0) {
          const jid = await this.resolveJid(sock, c.id).catch(() => c.id);
          this.leidoEnCelular(id, jid);
        }
      }
    });

    sock.ev.on('groups.update', (gs) => {
      for (const g of gs) if (g.id && g.subject) {
        this.groupNames.set(`${id}|${g.id}`, g.subject);
        q.setChatName.run(g.subject, id, g.id);
      }
    });
  }

  async loadGroups(id, sock) {
    const groups = await sock.groupFetchAllParticipating();
    for (const g of Object.values(groups)) {
      this.groupNames.set(`${id}|${g.id}`, g.subject);
      q.setChatName.run(g.subject, id, g.id);
    }
    this.emit('refresh', { sessionId: id });
  }

  // El @lid de un número (si WhatsApp ya lo conoce en esta sesión)
  async lidDe(sid, pnJid) {
    try { const l = await this.sessions.get(sid)?.sock?.signalRepository?.lidMapping?.getLIDForPN(pnJid); return l ? jidNormalizedUser(l) : null; } catch { return null; }
  }

  saveContact(sid, c) {
    let jid = c.id;
    if (jid?.endsWith('@lid') && c.phoneNumber) jid = c.phoneNumber;
    if (!jid || jid.endsWith('@g.us')) return;
    jid = jidNormalizedUser(jid);
    const name = c.name || c.verifiedName || c.notify || null;
    if (!name) return;
    q.upsertContact.run({ session_id: sid, jid, name });
    if (c.name) q.setChatName.run(c.name, sid, jid); // nombre agendado en el celu gana
  }

  // Los chats se guardan por número (@s.whatsapp.net). Si WhatsApp manda un @lid, lo traducimos.
  async resolveJid(sock, jid, alt) {
    if (jid?.endsWith('@lid')) {
      if (alt?.endsWith('@s.whatsapp.net')) return jidNormalizedUser(alt);
      // Traducciones aprendidas (por ejemplo cuando Kommo nos dice el teléfono de ese cliente)
      try { const r = db.prepare('SELECT pn FROM lid_map WHERE lid = ?').get(jidNormalizedUser(jid)); if (r?.pn) return r.pn; } catch {}
      try {
        const pn = await sock.signalRepository?.lidMapping?.getPNForLID(jid);
        if (pn) return jidNormalizedUser(pn);
      } catch {}
    }
    return jidNormalizedUser(jid);
  }

  async saveMessage(sid, sock, m, { live, notify }) {
    const key = m.key || {};
    const rawJid = key.remoteJid;
    // Mensaje que llegó cifrado y no se pudo leer (stub CIPHERTEXT): señal de vinculación dañada
    // Se guarda id y remitente: si WhatsApp lo reenvía y después se lee bien (reintento), deja de contar
    if (!m.message && m.messageStubType === 2 && !key.fromMe && live && rawJid && !rawJid.endsWith('@broadcast') && !rawJid.endsWith('@g.us') && !rawJid.endsWith('@newsletter')) {
      (this.noDescifrados ||= new Map());
      const l = (this.noDescifrados.get(sid) || []).filter(x => Date.now() - x.at < 3600 * 1000 && x.id !== key.id);
      l.push({ id: key.id, jid: key.participant || rawJid, at: Date.now() }); this.noDescifrados.set(sid, l.slice(-300));
    }
    if (rawJid && m.message && key.id && this.noDescifrados?.get(sid)?.some(x => x.id === key.id)) {
      this.noDescifrados.set(sid, this.noDescifrados.get(sid).filter(x => x.id !== key.id));   // el reintento llegó bien
    }
    if (!rawJid || !m.message) return;
    if (live && !key.fromMe && !rawJid.endsWith('@broadcast')) {
      (this.descifrados ||= new Map());
      const ok = (this.descifrados.get(sid) || []).filter(t => Date.now() - t < 3600 * 1000);
      ok.push(Date.now()); this.descifrados.set(sid, ok.slice(-500));
    }
    if (rawJid === 'status@broadcast' || rawJid.endsWith('@newsletter') || rawJid.endsWith('@broadcast')) return;
    const c = parseContent(m.message);
    if (!c) return;

    const jid = await this.resolveJid(sock, rawJid, key.remoteJidAlt);
    const isGroup = jid.endsWith('@g.us');
    const fromMe = key.fromMe ? 1 : 0;
    const ts = toNum(m.messageTimestamp);

    let senderName = null;
    if (isGroup && !fromMe) {
      const pj = await this.resolveJid(sock, key.participant, key.participantAlt);
      senderName = m.pushName || q.getContact.get(sid, pj)?.name || pj?.split('@')[0];
    }
    if (!isGroup && !fromMe && m.pushName) q.upsertContact.run({ session_id: sid, jid, name: m.pushName });

    const isMedia = ['image', 'video', 'audio', 'document', 'sticker'].includes(c.type);
    const row = {
      session_id: sid, id: key.id, jid, from_me: fromMe, sender_name: senderName, ts,
      type: c.type, text: c.text || null, media_file: null, media_mime: c.mime || null,
      file_name: c.fileName || null, seconds: c.seconds || null, ptt: c.ptt || 0,
      status: toNum(m.status ?? 0) || 0,
      raw: JSON.stringify({ key: m.key, message: m.message, messageTimestamp: ts }, BufferJSON.replacer),
      by_bot: this.botIds.has(key.id) ? 1 : 0,
    };
    // Un "entregado/leído" que llegó antes de guardar el mensaje se aplica ahora
    const temprano = this.estadosPendientes?.get(`${sid}|${key.id}`);
    if (temprano) { row.status = Math.max(row.status || 0, temprano); this.estadosPendientes.delete(`${sid}|${key.id}`); }
    const inserted = q.insertMsg.run(row).changes > 0;
    // Ya estaba guardado pero llega con un estado más nuevo (WhatsApp a veces manda el tilde junto con el mensaje)
    if (!inserted && row.status) this.ponerEstado(sid, key.id, row.status);

    const chatName = isGroup ? this.groupNames.get(`${sid}|${jid}`) || null
      : q.getContact.get(sid, jid)?.name || null;
    const preview = (c.type === 'text' || c.type === 'location' ? '' : PREVIEW[c.type] + (c.text ? ' ' : '')) + (c.text && c.type !== 'location' ? c.text : '');
    // Mensajes de control del Vigilante entre celulares del ARM: se guardan (para el control) pero no ensucian la bandeja
    const control = c.type === 'text' && /^👁️ Control automático del ARM/.test(c.text || '');
    if (control) {
      if (inserted && !fromMe && this.sordos?.delete(sid)) { this.fallas?.delete(sid); console.log(`👂 ${q.getSession.get(sid)?.name || sid} vuelve a recibir mensajes`); this.emitState(sid); }
      return;
    }
    if (inserted) {
      q.upsertChat.run({
        session_id: sid, jid, name: chatName, is_group: isGroup ? 1 : 0, last_ts: ts,
        last_preview: (preview || PREVIEW[c.type]).slice(0, 120), last_from_me: fromMe,
        unread: live && notify && !fromMe ? 1 : 0,
      });
    }
    if (!inserted || !live) return;
    // Le entró un mensaje en vivo: recibe bien, deja de estar marcado como sordo
    if (!fromMe && (this.sordos?.has(sid) || this.fallas?.has(sid))) {
      this.fallas?.delete(sid);
      if (this.sordos?.delete(sid)) { console.log(`👂 ${q.getSession.get(sid)?.name || sid} vuelve a recibir mensajes`); this.emitState(sid); }
    }
    // Una persona respondió (desde el celular o el panel, no ARA): ese chat ya está leído
    if (fromMe && !row.by_bot) q.resetUnread.run(sid, jid);

    const { raw, ...pub } = row;
    this.emit('message', { message: pub, chat: { ...q.getChat.get(sid, jid), session_name: q.getSession.get(sid)?.name } });

    if (isMedia && !this.skipDownload.has(key.id) && (!c.size || c.size <= MAX_EAGER_BYTES) && c.type !== 'video') {
      this.downloadMedia(sid, key.id).catch(e => logger.warn(e?.message, 'media'));
    }
  }

  // Descarga (si hace falta) y devuelve la fila del mensaje con media_file
  downloadMedia(sid, msgId) {
    if (q.getMsg.get(sid, msgId)?.media_file === '') return Promise.reject(new Error('Archivo vencido: se borró en la limpieza automática'));
    const ch = this.canal(sid); if (ch) return ch.downloadMedia(sid, msgId);
    const k = sid + '|' + msgId;
    if (this.downloads.has(k)) return this.downloads.get(k);
    const p = (async () => {
      const row = q.getMsg.get(sid, msgId);
      if (!row) throw new Error('Mensaje no encontrado');
      if (row.media_file && fs.existsSync(path.join(DATA_DIR, 'media', row.media_file))) return row;
      const msg = JSON.parse(row.raw, BufferJSON.reviver);
      const sock = this.sessions.get(sid)?.sock;
      const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock?.updateMediaMessage });
      return this.storeMedia(sid, row, buf);
    })().finally(() => this.downloads.delete(k));
    this.downloads.set(k, p);
    return p;
  }

  // Los bytes de una foto o un PDF que llegó
  async leerArchivo(sid, msgId) {
    const row = await this.downloadMedia(sid, msgId);
    return fs.promises.readFile(path.join(DATA_DIR, 'media', row.media_file));
  }

  async storeMedia(sid, row, buf) {
    let out = buf, mime = (row.media_mime || 'application/octet-stream').split(';')[0];
    if (row.type === 'audio') {
      try { out = await toMp3(buf); mime = 'audio/mpeg'; } catch (e) { logger.warn(e.message); }
    }
    const dir = path.join(DATA_DIR, 'media', sid);
    fs.mkdirSync(dir, { recursive: true });
    const file = `${sid}/${row.id.replace(/[^A-Za-z0-9_-]/g, '')}.${mime === 'audio/mpeg' ? 'mp3' : extFor(mime, row.file_name)}`;
    fs.writeFileSync(path.join(DATA_DIR, 'media', file), out);
    q.setMsgMedia.run(file, mime, sid, row.id);
    // Foto de un cliente (chat 1 a 1, de los últimos 2 días) en un celular de LAILA (Tutu Match): va al Tutu Market,
    // que descarta lo que no sea un vehículo. En los celulares de ARA (compradores) las fotos no se suben.
    if (row.type === 'image' && !row.from_me && row.jid?.endsWith('@s.whatsapp.net') && Date.now() / 1000 - (row.ts || 0) < 2 * 86400 && agenteDe(sid) === 'laila') {
      subirFotoMarket(sid, row.jid, out, mime, row.id).catch(() => {});
    }
    this.emit('media', { sessionId: sid, id: row.id, media_file: file, media_mime: mime });
    return { ...row, media_file: file, media_mime: mime };
  }

  sockOf(sid) {
    const s = this.sessions.get(sid);
    if (!s?.sock || s.status !== 'open') throw new Error('Ese celular no está conectado');
    return s.sock;
  }

  // Tildes como WhatsApp: 2 = enviado (1 tilde), 3 = entregado (2 tildes), 4 o más = leído (2 tildes azules)
  ponerEstado(sid, msgId, status) {
    if (!status) return;
    const r = q.setMsgStatus.run(status, sid, msgId);
    if (!r.changes) {
      // Todavía no se guardó el mensaje: se recuerda un rato y se aplica al guardarlo
      this.estadosPendientes = this.estadosPendientes || new Map();
      const k = `${sid}|${msgId}`;
      this.estadosPendientes.set(k, Math.max(this.estadosPendientes.get(k) || 0, status));
      setTimeout(() => this.estadosPendientes?.delete(k), 5 * 60 * 1000);
      return;
    }
    const fila = q.getMsg.get(sid, msgId);
    this.emit('status', { sessionId: sid, id: msgId, status: fila?.status ?? status });
  }

  async afterSend(sid, sock, sent, buf) {
    await this.saveMessage(sid, sock, sent, { live: true, notify: false });
    if (buf) {
      const row = q.getMsg.get(sid, sent.key.id);
      if (row) await this.storeMedia(sid, row, buf);
    }
    this.skipDownload.delete(sent.key.id);
    return q.getMsg.get(sid, sent.key.id);
  }

  // Sticker (webp 512x512). En Instagram/Facebook no se mandan stickers.
  async sendSticker(sid, jid, buf, { byBot } = {}) {
    { const kb = this.salidaKommo?.(sid, jid, byBot); if (kb) return kb.sendSticker(sid, jid, buf); }
    if (this.canal(sid)) return null;
    const sock = this.sockOf(sid);
    const messageId = generateMessageIDV2(sock.user?.id);
    if (byBot) { this.botIds.add(messageId); setTimeout(() => this.botIds.delete(messageId), 10 * 60 * 1000); }
    const sent = await sock.sendMessage(jid, { sticker: buf }, { messageId });
    return this.afterSend(sid, sock, sent);
  }

  // Pin de ubicación de WhatsApp (en Instagram/Facebook se manda como link)
  async sendLocation(sid, jid, { lat, lng, nombre, direccion }, { byBot } = {}) {
    { const kb = this.salidaKommo?.(sid, jid, byBot); if (kb) return kb.sendLocation(sid, jid, { lat, lng, nombre, direccion }); }
    const ch = this.canal(sid);
    if (ch) return ch.sendText(sid, jid, `📍 ${nombre || ''} ${direccion || ''}\nhttps://maps.google.com/?q=${lat},${lng}`.trim(), { byBot });
    const sock = this.sockOf(sid);
    const messageId = generateMessageIDV2(sock.user?.id);
    if (byBot) { this.botIds.add(messageId); setTimeout(() => this.botIds.delete(messageId), 10 * 60 * 1000); }
    const sent = await sock.sendMessage(jid, { location: { degreesLatitude: lat, degreesLongitude: lng, name: nombre, address: direccion } }, { messageId });
    return this.afterSend(sid, sock, sent);
  }

  async sendText(sid, jid, text, { byBot } = {}) {
    // Línea atendida por Kommo (bot externo): lo que manda el bot va por la return_url del Salesbot
    { const kb = this.salidaKommo?.(sid, jid, byBot); if (kb) return kb.sendText(sid, jid, text); }
    const ch = this.canal(sid); if (ch) return ch.sendText(sid, jid, text, { byBot });
    const sock = this.sockOf(sid);
    const messageId = generateMessageIDV2(sock.user?.id);
    if (byBot) { this.botIds.add(messageId); setTimeout(() => this.botIds.delete(messageId), 10 * 60 * 1000); }
    const sent = await sock.sendMessage(jid, { text }, { messageId });
    this.controlarLlegada(sid, jid, sent?.key?.id);
    return this.afterSend(sid, sock, sent);
  }

  // DETECTOR DE CELULAR "SORDO": cuando un celular del CRM le escribe a otro celular del CRM (por ejemplo, el aviso de
  // derivación al vendedor), el mismo mensaje (mismo id) tiene que aparecer en el otro. Si a los 3 minutos no apareció,
  // ese celular está conectado pero WhatsApp no le pasa los mensajes al CRM: se reinicia una vez y, si sigue igual,
  // queda marcado para volver a vincularlo (se ve en el panel y se avisa por consola).
  controlarLlegada(desde, jid, msgId) {
    if (!msgId || !String(jid || '').endsWith('@s.whatsapp.net')) return;
    const tel = String(jid).split('@')[0].replace(/\D/g, '').slice(-10);
    const destino = q.listSessions.all().find(r => r.id !== desde && String(r.phone || '').replace(/\D/g, '').slice(-10) === tel);
    if (!destino || this.canal(destino.id)) return;
    setTimeout(() => {
      const s = this.sessions.get(destino.id);
      if (s?.status !== 'open') return;
      // Llegó, o le están entrando otros mensajes (entonces recibe bien y este se demoró): está bien
      const recibe = db.prepare('SELECT 1 FROM messages WHERE session_id = ? AND from_me = 0 AND ts > ? LIMIT 1').get(destino.id, Math.floor(Date.now() / 1000) - 15 * 60);
      if (q.getMsg.get(destino.id, msgId) || recibe) {
        if (this.sordos?.delete(destino.id)) { console.log(`👂 ${destino.name} vuelve a recibir mensajes`); this.emitState(destino.id); }
        this.fallas?.delete(destino.id);
        return;
      }
      this.fallas ||= new Map(); this.sordos ||= new Map();
      const n = (this.fallas.get(destino.id) || 0) + 1;
      this.fallas.set(destino.id, n);
      if (n === 1) {
        console.warn(`📵 ${destino.name}: no le llegó un mensaje de ${q.getSession.get(desde)?.name || desde}. Reinicio la conexión por las dudas.`);
        this.reiniciar(destino.id);
      } else if (!this.sordos.has(destino.id)) {
        this.sordos.set(destino.id, { desde: Date.now(), perdidos: n });
        console.error(`📵 ${destino.name} está conectado pero NO recibe mensajes en el CRM: hay que volver a vincularlo (Celulares → Desvincular y escanear el QR de nuevo)`);
        this.emitState(destino.id);
        this.emit('sordo', { sessionId: destino.id, name: destino.name });
      } else this.sordos.get(destino.id).perdidos = n;
    }, 5 * 60 * 1000);
  }

  // Marcar / desmarcar un celular como "sordo" (lo usa también el Vigilante en su revisión de cada hora)
  marcarSordo(id, info = {}) {
    this.sordos ||= new Map();
    const nuevo = !this.sordos.has(id);
    this.sordos.set(id, { desde: this.sordos.get(id)?.desde || Date.now(), ...info });
    if (nuevo) { this.emitState(id); this.emit('sordo', { sessionId: id, name: q.getSession.get(id)?.name }); }
    return nuevo;
  }
  limpiarSordo(id) {
    this.fallas?.delete(id);
    if (this.sordos?.delete(id)) { this.emitState(id); return true; }
    return false;
  }
  esSordo(id) { return !!this.sordos?.has(id); }

  // Reiniciar la conexión de un celular sin desvincularlo (mismo QR)
  async reiniciar(id) {
    if (this.canal(id)) return;
    const s = this.sessions.get(id);
    if (s?.sock) { s.stopping = true; try { s.sock.end(undefined); } catch {} }
    this.sessions.delete(id);
    if (fs.existsSync(path.join(DATA_DIR, 'auth', id, 'creds.json'))) await this.start(id);
  }

  // "Escribiendo..." en el celular del cliente
  async typing(sid, jid, on, mode = 'composing') {
    if (this.salidaKommo?.(sid, jid, true)) return;
    const ch = this.canal(sid); if (ch) return ch.typing(sid, jid, on);
    const s = this.sessions.get(sid);
    if (s?.status !== 'open') return;
    try { await s.sock.sendPresenceUpdate(on ? mode : 'paused', jid); } catch {}
  }

  setText(sid, id, text) {
    q.setMsgText.run(text, sid, id);
    this.emit('msgupdate', { sessionId: sid, id, text });
  }

  async sendVoice(sid, jid, recorded, { byBot } = {}) {
    { const kb = this.salidaKommo?.(sid, jid, byBot); if (kb) return kb.sendVoice(); }
    const ch = this.canal(sid); if (ch) return ch.sendVoice(sid, jid, recorded, { byBot });
    const sock = this.sockOf(sid);
    const ogg = await toVoiceNote(recorded);
    const seconds = await durationOf(ogg);
    const messageId = generateMessageIDV2(sock.user?.id);
    this.skipDownload.add(messageId);
    if (byBot) { this.botIds.add(messageId); setTimeout(() => this.botIds.delete(messageId), 10 * 60 * 1000); }
    const sent = await sock.sendMessage(jid, { audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds }, { messageId });
    return this.afterSend(sid, sock, sent, ogg);
  }

  async sendFile(sid, jid, buf, mimetype, fileName, caption, { byBot } = {}) {
    { const kb = this.salidaKommo?.(sid, jid, byBot); if (kb) return kb.sendFile(sid, jid, buf, mimetype, fileName, caption); }
    const ch = this.canal(sid); if (ch) return ch.sendFile(sid, jid, buf, mimetype, fileName, caption, { byBot });
    const sock = this.sockOf(sid);
    let content;
    if (/^image\/(jpeg|png|webp)/.test(mimetype)) content = { image: buf, caption, mimetype };
    else if (mimetype === 'video/mp4') content = { video: buf, caption, mimetype };
    else if (mimetype.startsWith('audio/')) content = { audio: buf, mimetype };
    else content = { document: buf, mimetype, fileName, caption };
    const messageId = generateMessageIDV2(sock.user?.id);
    this.skipDownload.add(messageId);
    if (byBot) { this.botIds.add(messageId); setTimeout(() => this.botIds.delete(messageId), 10 * 60 * 1000); }
    const sent = await sock.sendMessage(jid, content, { messageId });
    return this.afterSend(sid, sock, sent, buf);
  }

  // Abrir un chat en el CRM: se marca leído SOLO en el CRM. No se manda el "visto" a WhatsApp,
  // así en el celular el chat sigue como no leído (y el cliente no ve los tildes azules).
  async markRead(sid, jid) {
    q.resetUnread.run(sid, jid);
  }

  // Lo leyeron en el celular: también queda leído en el CRM
  leidoEnCelular(sid, jid) {
    const ch = q.getChat.get(sid, jid);
    if (!ch?.unread) return;
    q.resetUnread.run(sid, jid);
    this.emit('chatread', { sessionId: sid, jid });
  }

  async checkNumber(sid, phone) {
    const ch = this.canal(sid); if (ch) return ch.checkNumber(sid, phone);
    const sock = this.sockOf(sid);
    const [r] = await sock.onWhatsApp(phone.replace(/\D/g, ''));
    if (!r?.exists) throw new Error('Ese número no tiene WhatsApp');
    return jidNormalizedUser(r.jid);
  }

  // Volver a vincular: borra la vinculación vieja (dañada) y muestra un QR nuevo para escanear
  async revincular(id, { pairPhone } = {}) {
    if (this.canal(id)) throw new Error('Las cuentas de redes se reconectan desde Redes sociales');
    await this.logout(id);
    this.cortes?.delete(id); this.noDescifrados?.delete(id);
    await this.start(id, { pairPhone });
  }

  async logout(id) {
    const ch = this.canal(id); if (ch) return ch.logout(id);
    const s = this.sessions.get(id);
    if (s?.sock) {
      s.stopping = true;
      try { await s.sock.logout(); } catch {}
      try { s.sock.end(undefined); } catch {}
    }
    fs.rmSync(path.join(DATA_DIR, 'auth', id), { recursive: true, force: true });
    this.sordos?.delete(id); this.fallas?.delete(id);
    this.sessions.set(id, { status: 'logged_out' });
    this.emitState(id);
  }

  async remove(id) {
    const ch = this.canal(id);
    if (ch) await ch.remove(id); else await this.logout(id);
    this.sessions.delete(id);
    q.delSessionMsgs.run(id); q.delSessionChats.run(id); q.delSessionContacts.run(id); q.delSession.run(id);
    fs.rmSync(path.join(DATA_DIR, 'media', id), { recursive: true, force: true });
    this.emit('removed', { id });
  }
}

export default new WAManager();
