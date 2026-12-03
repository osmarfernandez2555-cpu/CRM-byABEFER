// REDES SOCIALES EN EL ARM — Instagram y Facebook (Messenger + comentarios) por la API oficial de Meta.
// Igual que Kommo: se conecta cada cuenta UNA vez con el login oficial de Facebook (OAuth) y Meta avisa sola,
// por un webhook, cada DM o comentario nuevo. Cada cuenta conectada aparece en el ARM como un "celular" más:
//   mf_<id de la página>  = Facebook (Messenger + comentarios de la página)
//   mi_<id de Instagram>  = Instagram (DMs + comentarios)
// Los chats usan jids propios:  <id>@fb / <id>@ig (mensajes privados) y <id>@fbc / <id>@igc (comentarios).
// Así la bandeja, ARA, la derivación, el embudo y los orígenes funcionan igual que con WhatsApp.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db, { q, DATA_DIR } from './db.js';
import wa from './wa.js';
import * as origenes from './origenes.js';

const V = process.env.META_GRAPH_VERSION || 'v23.0';
const GRAPH = () => (process.env.META_GRAPH_URL || 'https://graph.facebook.com').replace(/\/$/, '') + '/' + V;
const DIALOGO = () => (process.env.META_DIALOG_URL || 'https://www.facebook.com').replace(/\/$/, '') + '/' + V + '/dialog/oauth';
const APP_ID = () => process.env.META_APP_ID || '';
const APP_SECRET = () => process.env.META_APP_SECRET || '';
export const configurado = () => !!(APP_ID() && APP_SECRET());

// Permisos que se piden en el login (Facebook Login for Business): Messenger, comentarios de la página, DMs y comentarios de IG
export const PERMISOS = ['pages_show_list', 'pages_manage_metadata', 'pages_messaging', 'pages_read_engagement', 'pages_manage_engagement',
  'instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments', 'business_management'];

db.exec(`CREATE TABLE IF NOT EXISTS meta_cuentas (
  session_id TEXT PRIMARY KEY, red TEXT NOT NULL, page_id TEXT NOT NULL, ig_id TEXT, usuario TEXT, nombre TEXT,
  token TEXT NOT NULL, estado TEXT DEFAULT 'open', error TEXT, conectado_at INTEGER)`);
const st = {
  get: db.prepare('SELECT * FROM meta_cuentas WHERE session_id = ?'),
  todas: db.prepare('SELECT * FROM meta_cuentas ORDER BY red, nombre'),
  set: db.prepare(`INSERT INTO meta_cuentas (session_id, red, page_id, ig_id, usuario, nombre, token, estado, error, conectado_at)
    VALUES (@session_id, @red, @page_id, @ig_id, @usuario, @nombre, @token, 'open', NULL, @conectado_at)
    ON CONFLICT(session_id) DO UPDATE SET page_id = excluded.page_id, ig_id = excluded.ig_id, usuario = excluded.usuario, nombre = excluded.nombre,
      token = excluded.token, estado = 'open', error = NULL, conectado_at = excluded.conectado_at`),
  estado: db.prepare('UPDATE meta_cuentas SET estado = ?, error = ? WHERE session_id = ?'),
  del: db.prepare('DELETE FROM meta_cuentas WHERE session_id = ?'),
  sesion: db.prepare('INSERT INTO sessions (id, name, phone, created_at) VALUES (?, ?, NULL, ?) ON CONFLICT(id) DO NOTHING'),
  ultComentario: db.prepare(`SELECT id, raw FROM messages WHERE session_id = ? AND jid = ? AND from_me = 0 ORDER BY ts DESC LIMIT 1`),
  leidos: db.prepare('UPDATE messages SET status = MAX(COALESCE(status,0), ?) WHERE session_id = ? AND jid = ? AND from_me = 1 AND ts <= ?'),
};

export const esSocial = (sid) => /^m[fi]_/.test(String(sid || ''));
export const redDe = (sid) => (String(sid).startsWith('mi_') ? 'ig' : 'fb');
const esComentario = (jid) => /@(ig|fb)c$/.test(jid || '');
const idDe = (jid) => String(jid || '').split('@')[0];
const now = () => Math.floor(Date.now() / 1000);
const cuenta = (sid) => { const c = st.get.get(sid); if (!c) throw new Error('Esa cuenta de redes no está conectada'); return c; };

// ---------------- Llamadas a la API de Meta ----------------
async function graph(ruta, { method = 'GET', token, query = {}, body } = {}) {
  const u = new URL(GRAPH() + '/' + ruta.replace(/^\//, ''));
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  if (token) u.searchParams.set('access_token', token);
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(u, { method, signal: ctl.signal, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) {
      const e = j.error || {};
      const err = new Error(traducirError(e) || `Meta respondió ${r.status}`);
      err.code = e.code; err.sub = e.error_subcode;
      throw err;
    }
    return j;
  } finally { clearTimeout(t); }
}
function traducirError(e) {
  if (!e?.message) return '';
  if (e.code === 10 && /outside of allowed window|24 hour/i.test(e.message) || e.error_subcode === 2018278 || e.error_subcode === 2534022)
    return 'Pasaron más de 24 h desde el último mensaje del cliente: Meta no deja escribirle hasta que vuelva a escribir.';
  if (e.code === 190) return 'El permiso de Meta venció o se revocó. Volvé a conectar la cuenta desde Celulares → Redes sociales.';
  if (e.code === 200 || e.code === 10) return 'Meta no dio permiso para esto (' + e.message + '). Revisá los permisos de la app (App Review).';
  return e.message;
}
function marcarError(sid, e) {
  if (e?.code === 190) { st.estado.run('error', e.message, sid); wa.emit('session', wa.state(sid)); }
}

// ---------------- Conectar cuentas (OAuth) ----------------
const estadosOAuth = new Map();   // state -> expira
export function urlConectar(base) {
  if (!configurado()) throw new Error('Faltan las variables META_APP_ID y META_APP_SECRET en Railway');
  const state = crypto.randomBytes(16).toString('hex');
  estadosOAuth.set(state, Date.now() + 15 * 60 * 1000);
  const u = new URL(DIALOGO());
  u.searchParams.set('client_id', APP_ID());
  u.searchParams.set('redirect_uri', base + '/api/meta/callback');
  u.searchParams.set('state', state);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', PERMISOS.join(','));
  return u.toString();
}
// Vuelve del login de Facebook: guarda cada página (y su Instagram) como una cuenta del ARM y suscribe el webhook
export async function callback({ code, state, base }) {
  const exp = estadosOAuth.get(state); estadosOAuth.delete(state);
  if (!exp || exp < Date.now()) throw new Error('El enlace para conectar venció. Probá de nuevo.');
  const corto = await graph('oauth/access_token', { query: { client_id: APP_ID(), client_secret: APP_SECRET(), redirect_uri: base + '/api/meta/callback', code } });
  // Token de usuario de larga duración: los tokens de página que salen de él no vencen
  const largo = await graph('oauth/access_token', { query: { grant_type: 'fb_exchange_token', client_id: APP_ID(), client_secret: APP_SECRET(), fb_exchange_token: corto.access_token } });
  const pags = await graph('me/accounts', { token: largo.access_token, query: { fields: 'id,name,access_token,instagram_business_account{id,username,name}', limit: 100 } });
  const hechas = [];
  for (const p of pags.data || []) {
    const t = now();
    const fb = { session_id: 'mf_' + p.id, red: 'fb', page_id: p.id, ig_id: null, usuario: null, nombre: p.name, token: p.access_token, conectado_at: t };
    st.sesion.run(fb.session_id, 'Facebook · ' + p.name, Date.now()); st.set.run(fb); hechas.push(fb);
    const ig = p.instagram_business_account;
    if (ig?.id) {
      const c = { session_id: 'mi_' + ig.id, red: 'ig', page_id: p.id, ig_id: ig.id, usuario: ig.username || null, nombre: ig.name || ig.username || p.name, token: p.access_token, conectado_at: t };
      st.sesion.run(c.session_id, 'Instagram · @' + (ig.username || p.name), Date.now()); st.set.run(c); hechas.push(c);
    }
    try {
      await graph(p.id + '/subscribed_apps', { method: 'POST', token: p.access_token, query: { subscribed_fields: 'messages,message_echoes,messaging_postbacks,message_reads,message_deliveries,feed' } });
    } catch (e) { console.error(`📱 Redes: no pude suscribir el webhook de ${p.name}:`, e.message); }
  }
  for (const c of hechas) wa.emit('session', wa.state(c.session_id));
  console.log(`📱 Redes: ${hechas.length} cuenta(s) conectada(s): ${hechas.map(c => c.nombre).join(', ')}`);
  return hechas.map(c => ({ id: c.session_id, red: c.red, nombre: c.nombre }));
}

// ---------------- Webhook ----------------
export function verificarWebhook(query) {
  const tok = verifyToken();
  return query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === tok ? String(query['hub.challenge'] || '') : null;
}
export function verifyToken() {
  if (process.env.META_VERIFY_TOKEN) return process.env.META_VERIFY_TOKEN;
  let t = q.getSetting.get('meta_verify_token')?.value;
  if (!t) { t = 'arm-' + crypto.randomBytes(12).toString('hex'); q.setSetting.run('meta_verify_token', t); }
  return t;
}
// La firma X-Hub-Signature-256 prueba que el aviso viene de Meta (HMAC del cuerpo con el secreto de la app)
export function firmaValida(raw, firma) {
  if (!APP_SECRET()) return false;
  const esperada = 'sha256=' + crypto.createHmac('sha256', APP_SECRET()).update(raw || Buffer.alloc(0)).digest('hex');
  const a = Buffer.from(String(firma || '')), b = Buffer.from(esperada);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function procesar(body) {
  const red = body?.object === 'instagram' ? 'ig' : body?.object === 'page' ? 'fb' : null;
  if (!red) return;
  for (const entry of body.entry || []) {
    const sid = (red === 'ig' ? 'mi_' : 'mf_') + entry.id;
    if (!st.get.get(sid)) continue;                 // cuenta no conectada en el ARM
    for (const ev of entry.messaging || []) await mensajeDm(sid, red, ev).catch(e => console.error('📱 Redes (DM):', e.message));
    for (const ch of entry.changes || []) {
      if (red === 'ig' && ch.field === 'comments') await comentario(sid, red, ch.value).catch(e => console.error('📱 Redes (comentario):', e.message));
      if (red === 'fb' && ch.field === 'feed' && ch.value?.item === 'comment' && ch.value?.verb === 'add') await comentario(sid, red, ch.value).catch(e => console.error('📱 Redes (comentario):', e.message));
      if (red === 'ig' && ch.field === 'messages' && ch.value) await mensajeDm(sid, red, ch.value).catch(e => console.error('📱 Redes (DM):', e.message));
    }
  }
}

const TIPOS = { image: 'image', video: 'video', audio: 'audio', file: 'document', sticker: 'image', ig_reel: 'video', reel: 'video', share: 'text', story_mention: 'text' };
const MIME = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mp4', document: 'application/octet-stream' };
const PREVIEW = { image: '📷 Foto', video: '🎥 Video', audio: '🎤 Audio', document: '📄 Archivo' };

function guardar(sid, row, { nombre, notificar = true } = {}) {
  const full = { sender_name: null, media_file: null, media_mime: null, file_name: null, seconds: null, ptt: 0, status: row.from_me ? 2 : 0, by_bot: 0, ...row };
  const inserted = q.insertMsg.run(full).changes > 0;
  if (!inserted) return null;
  if (nombre && !row.from_me) q.upsertContact.run({ session_id: sid, jid: row.jid, name: nombre });
  const prev = (row.type === 'text' ? '' : (PREVIEW[row.type] || '') + (row.text ? ' ' : '')) + (row.text || '');
  q.upsertChat.run({
    session_id: sid, jid: row.jid, name: nombre || q.getContact.get(sid, row.jid)?.name || null, is_group: 0, last_ts: row.ts,
    last_preview: (prev || PREVIEW[row.type] || '').slice(0, 120), last_from_me: row.from_me, unread: notificar && !row.from_me ? 1 : 0,
  });
  if (row.from_me && !full.by_bot) q.resetUnread.run(sid, row.jid);
  const { raw, ...pub } = full;
  wa.emit('message', { message: pub, chat: { ...q.getChat.get(sid, row.jid), session_name: q.getSession.get(sid)?.name } });
  return full;
}
async function bajarAdjunto(sid, row, url) {
  try {
    const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    const mime = (r.headers.get('content-type') || row.media_mime || '').split(';')[0] || row.media_mime;
    await wa.storeMedia(sid, { ...row, media_mime: mime }, buf);
  } catch (e) { console.warn('📱 Redes: no pude bajar un adjunto:', e.message); }
}
async function nombreDe(sid, red, id, token) {
  const ya = q.getContact.get(sid, id + '@' + red)?.name;
  if (ya) return ya;
  try {
    const p = await graph(id, { token, query: { fields: red === 'ig' ? 'name,username' : 'first_name,last_name,name' } });
    return p.name || (p.username ? '@' + p.username : [p.first_name, p.last_name].filter(Boolean).join(' ')) || null;
  } catch { return null; }
}

async function mensajeDm(sid, red, ev) {
  const c = cuenta(sid);
  const propio = red === 'ig' ? c.ig_id : c.page_id;
  // Tildes: entregado / leído
  if (ev.read?.watermark || ev.delivery?.watermark) {
    const cli = ev.sender?.id; if (!cli) return;
    const jid = cli + '@' + red, hasta = Math.floor((ev.read?.watermark || ev.delivery?.watermark) / 1000) || now();
    if (st.leidos.run(ev.read ? 4 : 3, sid, jid, hasta).changes) wa.emit('chatstatus', { sessionId: sid, jid });
    return;
  }
  const m = ev.message || (ev.postback ? { mid: 'pb_' + ev.timestamp + '_' + ev.sender?.id, text: ev.postback.title || ev.postback.payload } : null);
  if (!m || m.is_deleted || m.is_unsupported) return;
  const eco = !!m.is_echo || ev.sender?.id === propio;
  const cli = eco ? ev.recipient?.id : ev.sender?.id;
  if (!cli) return;
  const jid = cli + '@' + red, ts = Math.floor((ev.timestamp || Date.now()) / 1000);
  const nombre = eco ? null : await nombreDe(sid, red, cli, c.token);
  const base = { session_id: sid, jid, from_me: eco ? 1 : 0, ts, by_bot: wa.botIds.has(m.mid) ? 1 : 0 };
  const adj = Array.isArray(m.attachments) ? m.attachments : [];
  let texto = m.text || '';
  if (m.reply_to?.story) texto = '↩️ Respondió a tu historia' + (texto ? ': ' + texto : '');
  const primero = !q.getChat.get(sid, jid);
  if (texto || !adj.length) guardar(sid, { ...base, id: m.mid, type: 'text', text: texto || '[mensaje]', raw: JSON.stringify({ red, ev }) }, { nombre });
  for (let i = 0; i < adj.length; i++) {
    const a = adj[i], tipo = TIPOS[a.type] || 'document', url = a.payload?.url;
    if (tipo === 'text') { guardar(sid, { ...base, id: m.mid + '_' + i, type: 'text', text: (a.type === 'story_mention' ? '📣 Te mencionó en su historia' : '🔗 Compartió una publicación') + (url ? '\n' + url : ''), raw: JSON.stringify({ red, a }) }, { nombre }); continue; }
    const row = guardar(sid, { ...base, id: m.mid + '_' + i, type: tipo, text: null, media_mime: MIME[tipo], file_name: a.payload?.title || null, raw: JSON.stringify({ red, url }) }, { nombre });
    if (row && url) bajarAdjunto(sid, row, url);
  }
  // Origen automático: si vino de un anuncio, "Campaña"; si no, la red
  const ref = ev.referral || m.referral;
  if (!eco && (primero || ref) && !origenes.origenDe(sid, jid)) {
    const lista = origenes.getOrigenes().map(o => o.id);
    try {
      if (ref && (ref.source === 'ADS' || ref.ad_id) && lista.includes('campana')) origenes.asignar(sid, jid, 'campana', { detalle: ref.ads_context_data?.ad_title || ref.ad_id || 'Anuncio de ' + (red === 'ig' ? 'Instagram' : 'Facebook'), auto: true });
      else if (red === 'ig' && lista.includes('instagram')) origenes.asignar(sid, jid, 'instagram', { auto: true });
      else if (red === 'fb' && lista.includes('facebook')) origenes.asignar(sid, jid, 'facebook', { auto: true });
    } catch {}
  }
}

async function comentario(sid, red, v) {
  const c = cuenta(sid);
  const de = v.from || {};
  const propio = red === 'ig' ? c.ig_id : c.page_id;
  if (!de.id || de.id === propio) return;            // nuestras propias respuestas ya se guardaron al mandarlas
  const id = red === 'ig' ? v.id : v.comment_id;
  const texto = red === 'ig' ? v.text : v.message;
  if (!id) return;
  const jid = de.id + '@' + red + 'c';
  const nombre = de.username ? '@' + de.username : de.name || null;
  const ts = v.created_time ? (typeof v.created_time === 'number' ? v.created_time : Math.floor(Date.parse(v.created_time) / 1000)) : now();
  const enDonde = red === 'ig' ? (v.media?.media_product_type === 'REELS' ? 'tu reel' : 'tu publicación') : 'tu publicación';
  guardar(sid, { session_id: sid, jid, id, from_me: 0, ts, type: 'text', text: `💬 Comentó en ${enDonde}: ${texto || ''}`.trim(),
    raw: JSON.stringify({ red, comentario: id, media: v.media?.id || v.post_id || null, padre: v.parent_id || null }) }, { nombre });
  if (!origenes.origenDe(sid, jid)) {
    const lista = origenes.getOrigenes().map(o => o.id), o = red === 'ig' ? 'instagram' : 'facebook';
    if (lista.includes(o)) try { origenes.asignar(sid, jid, o, { detalle: 'Comentario', auto: true }); } catch {}
  }
}

// ---------------- Responder ----------------
// Archivos que mandamos (fotos de autos, etc.): Meta los baja de una URL pública que dura un día
const PUB = () => path.join(DATA_DIR, 'media', 'pub');
const URL_BASE = () => (process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : 'https://arm-byabefer-production.up.railway.app')).replace(/\/$/, '');
function publicar(buf, ext) {
  fs.mkdirSync(PUB(), { recursive: true });
  const f = crypto.randomBytes(16).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(PUB(), f), buf);
  setTimeout(() => fs.rm(path.join(PUB(), f), { force: true }, () => {}), 24 * 3600 * 1000).unref?.();
  return URL_BASE() + '/api/meta/pub/' + f;
}
export function archivoPublico(nombre) {
  if (!/^[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(nombre)) return null;
  const p = path.join(PUB(), nombre);
  return fs.existsSync(p) ? p : null;
}

function filaEnviada(sid, jid, id, extra, byBot) {
  if (byBot) { wa.botIds.add(id); setTimeout(() => wa.botIds.delete(id), 10 * 60 * 1000); }
  const row = guardar(sid, { session_id: sid, jid, id, from_me: 1, ts: now(), status: 2, by_bot: byBot ? 1 : 0, raw: '{}', ...extra }, { notificar: false });
  return row ? q.getMsg.get(sid, id) : q.getMsg.get(sid, id);
}
async function enviarDm(c, red, cli, message) {
  return graph(c.page_id + '/messages', { method: 'POST', token: c.token, body: { recipient: { id: cli }, messaging_type: 'RESPONSE', message } });
}

const handler = {
  state(sid) {
    const r = q.getSession.get(sid), c = st.get.get(sid);
    return { id: sid, name: r?.name, phone: null, red: redDe(sid), usuario: c?.usuario || null, status: !c ? 'logged_out' : c.estado === 'error' ? 'error' : 'open', error: c?.error || null, qr: null, pairingCode: null };
  },
  async sendText(sid, jid, text, { byBot } = {}) {
    const c = cuenta(sid), red = redDe(sid);
    try {
      if (esComentario(jid)) {
        // Respuesta pública al último comentario de esa persona
        const ult = st.ultComentario.get(sid, jid);
        const cid = (() => { try { return JSON.parse(ult?.raw || '{}').comentario; } catch { return null; } })();
        if (!cid) throw new Error('No encuentro el comentario para responder');
        const r = await graph(cid + (red === 'ig' ? '/replies' : '/comments'), { method: 'POST', token: c.token, query: { message: text } });
        return filaEnviada(sid, jid, r.id || 'c' + Date.now(), { type: 'text', text, raw: JSON.stringify({ red, respuestaA: cid }) }, byBot);
      }
      const r = await enviarDm(c, red, idDe(jid), { text });
      return filaEnviada(sid, jid, r.message_id || 'm' + Date.now(), { type: 'text', text }, byBot);
    } catch (e) { marcarError(sid, e); throw e; }
  },
  async sendFile(sid, jid, buf, mimetype, fileName, caption, { byBot } = {}) {
    if (esComentario(jid)) throw new Error('A un comentario solo se le puede responder con texto. Para mandarle fotos, respondele por privado.');
    const c = cuenta(sid), red = redDe(sid);
    const tipo = /^image\//.test(mimetype) ? 'image' : /^video\//.test(mimetype) ? 'video' : /^audio\//.test(mimetype) ? 'audio' : 'file';
    if (red === 'ig' && tipo === 'file') throw new Error('Instagram no acepta documentos: mandá fotos, videos o un link.');
    const ext = (fileName?.split('.').pop() || mimetype.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 5).toLowerCase() || 'bin';
    try {
      const r = await enviarDm(c, red, idDe(jid), { attachment: { type: tipo, payload: { url: publicar(buf, ext), is_reusable: false } } });
      const tipoFila = { image: 'image', video: 'video', audio: 'audio', file: 'document' }[tipo];
      const fila = filaEnviada(sid, jid, r.message_id || 'm' + Date.now(), { type: tipoFila, text: null, media_mime: mimetype, file_name: fileName || null }, byBot);
      if (fila) await wa.storeMedia(sid, fila, buf);
      if (caption) await handler.sendText(sid, jid, caption, { byBot });
      return q.getMsg.get(sid, fila?.id);
    } catch (e) { marcarError(sid, e); throw e; }
  },
  async sendVoice() { throw new Error('Por Instagram y Facebook todavía no se pueden mandar audios desde el ARM: mandá un texto.'); },
  async typing(sid, jid, on) {
    if (esComentario(jid)) return;
    const c = st.get.get(sid); if (!c) return;
    try { await graph(c.page_id + '/messages', { method: 'POST', token: c.token, body: { recipient: { id: idDe(jid) }, sender_action: on ? 'typing_on' : 'typing_off' } }); } catch {}
  },
  async checkNumber() { throw new Error('En Instagram y Facebook no se puede empezar un chat: el cliente tiene que escribir primero.'); },
  async downloadMedia(sid, msgId) {
    const row = q.getMsg.get(sid, msgId);
    if (!row) throw new Error('Mensaje no encontrado');
    if (row.media_file && fs.existsSync(path.join(DATA_DIR, 'media', row.media_file))) return row;
    const url = (() => { try { return JSON.parse(row.raw || '{}').url; } catch { return null; } })();
    if (!url) throw new Error('Este archivo ya no está disponible en Meta');
    const r = await fetch(url); if (!r.ok) throw new Error('Este archivo ya no está disponible en Meta (los links vencen)');
    return wa.storeMedia(sid, row, Buffer.from(await r.arrayBuffer()));
  },
  async logout(sid) { st.estado.run('error', 'Desconectada desde el ARM', sid); wa.emit('session', wa.state(sid)); },
  async remove(sid) { st.del.run(sid); },
};

// Respuesta privada a un comentario: le llega por DM (Meta permite una por comentario, dentro de los 7 días)
export async function responderPrivado(sid, jid, text) {
  if (!esComentario(jid)) throw new Error('Esto es solo para comentarios');
  const c = cuenta(sid);
  const ult = st.ultComentario.get(sid, jid);
  const cid = (() => { try { return JSON.parse(ult?.raw || '{}').comentario; } catch { return null; } })();
  if (!cid) throw new Error('No encuentro el comentario');
  try {
    const r = await graph(c.page_id + '/messages', { method: 'POST', token: c.token, body: { recipient: { comment_id: cid }, message: { text } } });
    return filaEnviada(sid, jid, r.message_id || 'p' + Date.now(), { type: 'text', text: '🔒 Por privado: ' + text, raw: JSON.stringify({ privadoA: cid }) }, false);
  } catch (e) {
    if (/already|única|only one/i.test(e.message)) throw new Error('Ya le respondiste por privado a ese comentario: Meta permite una sola respuesta privada por comentario.');
    marcarError(sid, e); throw e;
  }
}

export function estado(base) {
  return {
    configurado: configurado(), webhook: base + '/webhooks/meta', verifyToken: verifyToken(), callback: base + '/api/meta/callback', permisos: PERMISOS,
    cuentas: st.todas.all().map(c => ({ id: c.session_id, red: c.red, nombre: c.nombre, usuario: c.usuario, estado: c.estado, error: c.error, conectado_at: c.conectado_at })),
  };
}

export function startSocial() {
  wa.registrarCanal('mf_', handler);
  wa.registrarCanal('mi_', handler);
  const n = st.todas.all().length;
  console.log(configurado() ? `📱 Redes: ${n} cuenta(s) de Instagram/Facebook conectada(s)` : '📱 Redes: faltan META_APP_ID y META_APP_SECRET para conectar Instagram y Facebook');
}
