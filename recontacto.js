// RECONTACTO: cuando el cliente deja de contestarle a ARA o a Laila, se le manda una secuencia de hasta 6 mensajes
// para retomar la charla (texto + sticker, memes/imágenes y un último mensaje de cierre con el sorteo).
//  1) A la hora (configurable): "¿Seguís ahí? ¿Me pasás la info que te pedí?" + un sticker al azar.
//  2) A las 2 horas del anterior: una imagen/meme al azar con un texto corto.
//  3, 4 y 5) Cada X horas (configurable): otra imagen/meme al azar con su texto.
//  6) Cada X horas: el mensaje final ("decime si seguís interesado… participás por las hamburguesas del 5 de cada mes").
// Se corta solo si el cliente contesta (arranca de cero cuando ARA vuelve a preguntar), si escribe una persona,
// si está derivado a un asesor, si tiene una visita agendada o si el lead está ganado / perdido / en visita.
// Solo sale dentro del horario de envío (no a la madrugada).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import db, { q, DATA_DIR } from './db.js';
import wa from './wa.js';
import * as embudo from './embudo.js';
import { toSticker } from './media.js';

const TZ = 'America/Argentina/Cordoba';
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const DIR = () => path.join(DATA_DIR, 'recontacto');

db.exec(`CREATE TABLE IF NOT EXISTS recontacto (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, paso INTEGER DEFAULT 0, ultimo_at INTEGER, cliente_ts INTEGER,
  estado TEXT DEFAULT 'activo', usados TEXT DEFAULT '[]', PRIMARY KEY (session_id, jid))`);
db.exec(`CREATE TABLE IF NOT EXISTS recontacto_media (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT NOT NULL, archivo TEXT NOT NULL, mime TEXT, nombre TEXT, created_at INTEGER)`);
db.exec(`CREATE TABLE IF NOT EXISTS sorteo (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, jid TEXT, nombre TEXT, telefono TEXT, motivo TEXT, created_at INTEGER)`);

const st = {
  get: db.prepare('SELECT * FROM recontacto WHERE session_id = ? AND jid = ?'),
  set: db.prepare(`INSERT INTO recontacto (session_id, jid, paso, ultimo_at, cliente_ts, estado, usados) VALUES (@session_id, @jid, @paso, @ultimo_at, @cliente_ts, @estado, @usados)
    ON CONFLICT(session_id, jid) DO UPDATE SET paso = excluded.paso, ultimo_at = excluded.ultimo_at, cliente_ts = excluded.cliente_ts, estado = excluded.estado, usados = excluded.usados`),
  del: db.prepare('DELETE FROM recontacto WHERE session_id = ? AND jid = ?'),
  activos: db.prepare(`SELECT COUNT(*) AS n FROM recontacto WHERE estado = 'activo'`),
  candidatos: db.prepare(`SELECT session_id, jid, name, last_ts FROM chats WHERE is_group = 0 AND last_from_me = 1 AND last_ts > ? ORDER BY last_ts DESC LIMIT 2000`),
  ultimo: db.prepare('SELECT from_me, by_bot, ts FROM messages WHERE session_id = ? AND jid = ? ORDER BY ts DESC LIMIT 1'),
  ultCliente: db.prepare('SELECT MAX(ts) AS ts FROM messages WHERE session_id = ? AND jid = ? AND from_me = 0'),
  humanoDespues: db.prepare('SELECT 1 FROM messages WHERE session_id = ? AND jid = ? AND from_me = 1 AND by_bot = 0 AND ts > ? LIMIT 1'),
  media: db.prepare('SELECT * FROM recontacto_media WHERE tipo = ? ORDER BY id'),
  mediaTodas: db.prepare('SELECT id, tipo, nombre, mime, created_at FROM recontacto_media ORDER BY tipo, id DESC'),
  mediaUna: db.prepare('SELECT * FROM recontacto_media WHERE id = ?'),
  mediaAdd: db.prepare('INSERT INTO recontacto_media (tipo, archivo, mime, nombre, created_at) VALUES (?,?,?,?,?)'),
  mediaDel: db.prepare('DELETE FROM recontacto_media WHERE id = ?'),
  sorteoAdd: db.prepare('INSERT INTO sorteo (session_id, jid, nombre, telefono, motivo, created_at) VALUES (?,?,?,?,?,?)'),
  sorteoYa: db.prepare('SELECT 1 FROM sorteo WHERE session_id = ? AND jid = ? AND created_at > ?'),
  sorteoLista: db.prepare(`SELECT s.*, se.name AS session_name FROM sorteo s LEFT JOIN sessions se ON se.id = s.session_id WHERE s.created_at > ? ORDER BY s.created_at DESC`),
};

// ---------------- Configuración ----------------
export const DEFAULTS = {
  enabled: true,
  desde: '09:00', hasta: '21:00',   // horario en que se puede mandar
  paso1Horas: 1,                    // primer recontacto (texto + sticker)
  paso2Horas: 2,                    // segundo (imagen) — horas después del primero
  cadaHoras: 24,                    // los siguientes (imágenes y el final) — cada cuántas horas
  pruebaTel: '',                    // MODO PRUEBA: con este número las horas pasan a ser MINUTOS (para ver el flujo completo rápido)
  textos: [
    '¡Hola {nombre}! 👋 ¿Seguís por ahí? ¿Me podés pasar la info que te pedí así avanzamos? 😊',
    '¿Te quedó alguna duda? Acá estoy para ayudarte 🙌',
    'Sigo por acá por si querés avanzar con el auto 🚗',
    '¿Lo pudiste pensar? Si querés te ayudo a encontrar la mejor opción 😉',
    '¿Seguimos? Te ayudo con lo que necesites 🙂',
    'Decime si seguís interesado 🙏 Soy una máquina 🤖, no importa si me decís que no: así ya no te envío más mensajes. Y si me contás el motivo del desinterés, participás por unas hamburguesas dobles 🍔🍔 que se sortean todos los 5 de cada mes. Avisame así ya te dejo de molestar. ¡Gracias!',
  ],
};
export function getConfig() {
  let v = {}; try { v = JSON.parse(q.getSetting.get('recontacto')?.value || '{}'); } catch {}
  const c = { ...JSON.parse(JSON.stringify(DEFAULTS)), ...v };
  c.textos = DEFAULTS.textos.map((t, i) => (typeof c.textos?.[i] === 'string' ? c.textos[i] : t));
  return c;
}
const hhmm = (t, d) => (/^\d{1,2}:\d{2}$/.test(String(t || '')) ? String(t).padStart(5, '0') : d);
export function saveConfig(b = {}) {
  const c = getConfig();
  for (const k of ['enabled', 'desde', 'hasta', 'paso1Horas', 'paso2Horas', 'cadaHoras', 'textos', 'pruebaTel']) if (b[k] !== undefined) c[k] = b[k];
  c.enabled = !!c.enabled;
  c.pruebaTel = String(c.pruebaTel || '').replace(/\D/g, '').slice(-13);
  c.desde = hhmm(c.desde, '09:00'); c.hasta = hhmm(c.hasta, '21:00');
  c.paso1Horas = Math.min(48, Math.max(0.25, +c.paso1Horas || 1));
  c.paso2Horas = Math.min(72, Math.max(0.5, +c.paso2Horas || 2));
  c.cadaHoras = Math.min(168, Math.max(1, +c.cadaHoras || 24));
  c.textos = DEFAULTS.textos.map((t, i) => String(Array.isArray(c.textos) ? c.textos[i] ?? t : t).slice(0, 1000));
  q.setSetting.run('recontacto', JSON.stringify(c));
  return c;
}

function enHorario(c) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const m = (+p.hour % 24) * 60 + (+p.minute);
  const a = (t) => { const [h, mm] = t.split(':').map(Number); return h * 60 + mm; };
  return m >= a(c.desde) && m < a(c.hasta);
}
const horasDelPaso = (c, paso) => (paso === 1 ? c.paso1Horas : paso === 2 ? c.paso2Horas : c.cadaHoras);

// ---------------- Galería (stickers e imágenes/memes) ----------------
export async function agregarMedia(tipo, buf, mime, nombre) {
  if (!['sticker', 'imagen'].includes(tipo)) throw new Error('Tipo inválido');
  if (!/^image\//.test(mime || '')) throw new Error('Tiene que ser una imagen (png, jpg, webp o gif)');
  fs.mkdirSync(DIR(), { recursive: true });
  let datos = buf, ext = (mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '');
  if (tipo === 'sticker') { datos = await toSticker(buf); ext = 'webp'; mime = 'image/webp'; }
  const archivo = crypto.randomBytes(10).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(DIR(), archivo), datos);
  const r = st.mediaAdd.run(tipo, archivo, mime, String(nombre || '').slice(0, 120), now());
  return { id: r.lastInsertRowid, tipo };
}
export function borrarMedia(id) {
  const m = st.mediaUna.get(id);
  if (!m) return false;
  fs.rmSync(path.join(DIR(), m.archivo), { force: true });
  st.mediaDel.run(id);
  return true;
}
export function archivoMedia(id) { const m = st.mediaUna.get(id); return m ? { path: path.join(DIR(), m.archivo), mime: m.mime } : null; }
export const listaMedia = () => st.mediaTodas.all();
function alAzar(tipo, usados) {
  const l = st.media.all(tipo);
  if (!l.length) return null;
  const nuevos = l.filter(m => !usados.includes(m.id));
  const pool = nuevos.length ? nuevos : l;
  return pool[Math.floor(Math.random() * pool.length)];
}

// ---------------- Sorteo de hamburguesas (5 de cada mes) ----------------
export function anotarSorteo(sid, jid, motivo) {
  if (st.sorteoYa.get(sid, jid, now() - 30 * 86400)) return false;
  const chat = q.getChat.get(sid, jid) || {}, L = q.getLead.get(sid, jid) || {};
  const tel = jid.endsWith('@s.whatsapp.net') ? '+' + jid.split('@')[0] : '';
  st.sorteoAdd.run(sid, jid, L.nombre || chat.name || null, tel, String(motivo || '').slice(0, 400), now());
  return true;
}
export const participantes = (dias = 45) => st.sorteoLista.all(now() - dias * 86400);

// Cortar la secuencia de un chat (lead perdido, ganado, el cliente dijo que no, etc.)
export function cerrar(sid, jid) {
  const r = st.get.get(sid, jid);
  st.set.run({ session_id: sid, jid, paso: r?.paso || 0, ultimo_at: r?.ultimo_at || now(), cliente_ts: r?.cliente_ts || now(), estado: 'cerrado', usados: r?.usados || '[]' });
}

// ---------------- La revisión (cada 5 minutos) ----------------
let ara = null, corriendo = false;
const tiposCerrados = new Set(['ganado', 'perdido', 'visita']);

function nombreCorto(sid, jid) {
  const L = q.getLead.get(sid, jid), c = q.getChat.get(sid, jid);
  const n = String(L?.nombre || c?.name || '').trim().split(/\s+/)[0] || '';
  return /^[\p{L}]{2,}$/u.test(n) ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : '';
}
const conNombre = (t, n) => String(t || '').replace(/\s?\{\s*nombre\s*\}/g, n ? ' ' + n : '').replace(/ {2,}/g, ' ').trim();

let vueltaCompleta = true, ultimaCompleta = 0;
// ¿Lo último que dijo el bot (sin contar los mensajes de recontacto) deja esperando algo del cliente?
// Solo se recontacta si el bot le preguntó o le pidió algo y no lo cerró ("te escriben", "no hace falta que mandes nada"…)
const ultBot = db.prepare(`SELECT type, text FROM messages WHERE session_id = ? AND jid = ? AND from_me = 1 AND by_bot = 1 AND ts > ? ORDER BY ts DESC LIMIT 15`);
const PIDE = /\?|\b(pas[aá]me|mand[aá]me|envi[aá]me|cont[aá]me|dec[ií]me|necesito|me (pas[aá]s|mand[aá]s|cont[aá]s|dec[ií]s)|quedo a la espera|aguardo)\b/i;
const CIERRA = /(te (escriben|escribe|contactan|contacta|llaman|llama|avisamos|aviso)|un asesor te|el equipo|no hace falta que (vuelvas a )?mand|ya (lo |la )?(cargu[eé]|registr[eé]|anot[eé])|qued[oó] (cargad|agendad|anotad)|te esperamos|nos vemos|que tengas (un )?(buen|lindo)|gracias por (tu|la) (paciencia|info|consulta)|algo m[aá]s en (lo|que)|alguna otra (duda|consulta))/i;
function esperaRespuesta(sid, jid, desde, c) {
  const propios = c.textos.map(t => conNombre(t, '').replace(/^¡Hola!?\s*/i, '').slice(0, 25).toLowerCase()).filter(x => x.length > 8);
  for (const m of ultBot.all(sid, jid, desde)) {
    const t = String(m.text || '');
    if (m.type !== 'text' || !t.trim()) continue;                                   // stickers, memes, fotos
    const tl = t.toLowerCase();
    if (propios.some(p => tl.includes(p))) continue;                                // es un mensaje del recontacto
    return PIDE.test(t) && !CIERRA.test(t);
  }
  return false;
}

export async function revisar({ forzar = false } = {}) {
  const c = getConfig();
  // Cada minuto se mira el número de prueba; la vuelta completa (todos los clientes) va cada 5 minutos
  vueltaCompleta = forzar || Date.now() - ultimaCompleta >= 5 * 60 * 1000 - 5000;
  if (vueltaCompleta && !corriendo) ultimaCompleta = Date.now();
  if (!vueltaCompleta && !c.pruebaTel) return;
  if (corriendo || !c.enabled || !ara || !enHorario(c)) return;
  corriendo = true;
  let enviados = 0;
  try {
    const tels = new Set(wa.list().map(s => String(s.phone || '').replace(/\D/g, '').slice(-10)).filter(Boolean));
    for (const ch of st.candidatos.all(now() - 8 * 86400)) {
      const { session_id: sid, jid } = ch;
      const prueba = !!c.pruebaTel && jid.split('@')[0].slice(-10) === c.pruebaTel.slice(-10);
      if (!prueba && (enviados >= 8 || !vueltaCompleta)) continue;         // de a poco: como mucho 8 por vuelta (cada 5 min)
      if (!/@(s\.whatsapp\.net|lid|ig|fb)$/.test(jid)) continue;
      if (tels.has(jid.split('@')[0].slice(-10))) continue;               // charla entre celulares de Tutu
      if (wa.state(sid)?.status !== 'open') continue;
      if (!ara.canReply(sid, jid) || ara.enDerivacion(sid, jid)) continue; // ARA/Laila no atiende ese chat o está con un asesor
      const ult = st.ultimo.get(sid, jid);
      if (!ult || !ult.from_me || !ult.by_bot) continue;                   // lo último tiene que ser de ARA/Laila (o del recontacto)
      const cli = st.ultCliente.get(sid, jid)?.ts || 0;
      if (!cli || cli < now() - 6 * 86400) continue;                       // el cliente escribió alguna vez, y no hace tanto
      if (st.humanoDespues.get(sid, jid, cli)) continue;                   // una persona le escribió: lo maneja ella
      if (tiposCerrados.has(embudo.tipoDeChat(sid, jid))) continue;
      if (q.citasDeChat.all(sid, jid).length) continue;                    // tiene visita agendada
      let r = st.get.get(sid, jid);
      if (r && cli > (r.cliente_ts || 0)) { st.del.run(sid, jid); r = null; }   // el cliente contestó: secuencia nueva
      if (r && r.estado !== 'activo') continue;
      // Si el bot no quedó esperando nada del cliente (ya tiene la info, o le dijo que lo contactan), no se recontacta
      if (!esperaRespuesta(sid, jid, cli, c)) { if (r) cerrar(sid, jid); continue; }
      const paso = (r?.paso || 0) + 1;
      if (paso > 6) continue;
      const base = r?.ultimo_at || ult.ts;
      if (now() - base < horasDelPaso(c, paso) * (prueba ? 60 : 3600)) continue;   // en modo prueba, horas = minutos
      const usados = (() => { try { return JSON.parse(r?.usados || '[]'); } catch { return []; } })();
      const n = nombreCorto(sid, jid), texto = conNombre(c.textos[paso - 1], n);
      try {
        if (paso === 1) {
          if (texto) await wa.sendText(sid, jid, texto, { byBot: true });
          const stk = alAzar('sticker', usados);
          if (stk && wa.sendSticker) { await sleep(1500); await wa.sendSticker(sid, jid, fs.readFileSync(path.join(DIR(), stk.archivo)), { byBot: true }).catch(() => {}); usados.push(stk.id); }
        } else if (paso <= 5) {
          const img = alAzar('imagen', usados);
          if (img) { await wa.sendFile(sid, jid, fs.readFileSync(path.join(DIR(), img.archivo)), img.mime || 'image/jpeg', img.nombre || 'imagen.jpg', texto || undefined, { byBot: true }); usados.push(img.id); }
          else if (texto) await wa.sendText(sid, jid, texto, { byBot: true });
        } else if (texto) await wa.sendText(sid, jid, texto, { byBot: true });
        st.set.run({ session_id: sid, jid, paso, ultimo_at: now(), cliente_ts: cli, estado: paso >= 6 ? 'fin' : 'activo', usados: JSON.stringify(usados.slice(-30)) });
        enviados++;
        console.log(`🔁 Recontacto ${paso}/6 a ${ch.name || jid.split('@')[0]} (${q.getSession.get(sid)?.name || sid})${prueba ? ' [PRUEBA]' : ''}`);
        await sleep(prueba ? 3000 : 15000 + Math.random() * 15000);      // espaciado, para no parecer un robot
      } catch (e) { console.warn(`🔁 Recontacto: no pude mandarle a ${jid.split('@')[0]}:`, e.message); }
    }
  } finally { corriendo = false; }
}

// Modo prueba: borra el recontacto de los chats del número de prueba para volver a probar desde el paso 1
export function reiniciarPrueba() {
  const t = getConfig().pruebaTel;
  if (!t) throw new Error('Primero cargá el número de prueba y guardá');
  return db.prepare("DELETE FROM recontacto WHERE substr(jid, 1, instr(jid, '@') - 1) LIKE ?").run('%' + t.slice(-10)).changes;
}

export function estado() { return { ...getConfig(), activos: st.activos.get().n, media: listaMedia(), sorteo: participantes() }; }

export function startRecontacto(araInstancia) {
  ara = araInstancia;
  const c = getConfig();
  console.log(c.enabled ? `🔁 Recontacto: prendido (1ro a las ${c.paso1Horas} h, 2do a las ${c.paso2Horas} h, después cada ${c.cadaHoras} h; ${st.media.all('sticker').length} sticker(s), ${st.media.all('imagen').length} imagen(es))` : '🔁 Recontacto: apagado');
  setInterval(() => revisar().catch(e => console.error('🔁 Recontacto:', e.message)), 60 * 1000);
}
