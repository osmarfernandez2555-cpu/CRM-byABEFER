// ARA Y LAILA DENTRO DE KOMMO (bot externo — instrucciones de ClikData, 10/12/2026)
// Las líneas de Tutu Match y ARA están en Kommo por la API oficial. Cuando el cliente escribe:
//   1. Kommo → ClikData lanza el Salesbot de la línea → el Salesbot hace POST a nuestra URL
//      (form-urlencoded: return_url, token, data[lead], data[message]).
//   2. Contestamos 200 al instante, buscamos el teléfono del cliente en Kommo (con el ID del lead),
//      guardamos el mensaje en el chat del celular de esa línea y ARA / Laila lo trabajan como siempre.
//   3. Todo lo que el bot "manda" mientras atiende ese mensaje se junta y se manda UNA vez a la return_url
//      (Authorization: Bearer <token de Kommo>, cuerpo { data: { message } }). El Salesbot se lo envía al cliente.
// Modo "ARM primero" (por defecto): si el celular está vinculado y andando en el ARM, ARA/Laila contestan por el ARM
// (audios, fotos, stickers, ubicación) y el llamado de Kommo se deja pasar. Si el celular se cae o queda sordo,
// contestan por Kommo (solo texto) hasta que se vuelva a vincular. Modo "solo Kommo": siempre por Kommo. El token va SOLO en la variable de Railway KOMMO_TOKEN.
import crypto from 'crypto';
import db, { q } from './db.js';
import wa from './wa.js';

const TOKEN = () => process.env.KOMMO_TOKEN || '';
const SUB = () => (process.env.KOMMO_SUBDOMINIO || 'admtutuautomotores').replace(/\.kommo\.com.*$/, '');
const URL_BASE = () => (process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : 'https://arm-byabefer-production.up.railway.app')).replace(/\/$/, '');
const now = () => Math.floor(Date.now() / 1000);
const VENCE_MS = 10 * 60 * 1000;          // una return_url se usa hasta 10 min después de recibida
const ESPERA_ENVIO = 4000;                // se junta todo lo que el bot manda en una tanda y se envía 4 s después del último

db.exec(`CREATE TABLE IF NOT EXISTS kommo_leads (lead_id INTEGER PRIMARY KEY, telefono TEXT, nombre TEXT, contacto_id INTEGER, at INTEGER)`);
db.exec(`CREATE TABLE IF NOT EXISTS lid_map (lid TEXT PRIMARY KEY, pn TEXT, at INTEGER)`);
db.exec(`CREATE TABLE IF NOT EXISTS kommo_bot_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, linea TEXT, lead_id INTEGER, jid TEXT, entrada TEXT, salida TEXT, ok INTEGER, error TEXT)`);
const st = {
  lead: db.prepare('SELECT * FROM kommo_leads WHERE lead_id = ?'),
  leadSet: db.prepare('INSERT INTO kommo_leads (lead_id, telefono, nombre, contacto_id, at) VALUES (?,?,?,?,?) ON CONFLICT(lead_id) DO UPDATE SET telefono = excluded.telefono, nombre = excluded.nombre, contacto_id = excluded.contacto_id, at = excluded.at'),
  log: db.prepare('INSERT INTO kommo_bot_log (at, linea, lead_id, jid, entrada, salida, ok, error) VALUES (?,?,?,?,?,?,?,?)'),
  logUlt: db.prepare(`SELECT l.*, c.name FROM kommo_bot_log l LEFT JOIN chats c ON c.jid = l.jid AND c.session_id = ? ORDER BY l.id DESC LIMIT ?`),
  recientes: db.prepare('SELECT id, text, ts FROM messages WHERE session_id = ? AND jid = ? AND from_me = 0 AND ts > ? ORDER BY ts DESC LIMIT 5'),
};

// ---------------- Configuración ----------------
// lineas: qué celular del ARM es cada línea de Kommo (ahí se guarda la charla y viven ARA / Laila)
export function getConfig() {
  let v = {}; try { v = JSON.parse(q.getSetting.get('kommo_bot')?.value || '{}'); } catch {}
  const c = { enabled: true, modo: 'arm', lineas: { ara: '', laila: '', lolo: '' }, secreto: '', ...v };
  if (!['arm', 'kommo'].includes(c.modo)) c.modo = 'arm';
  c.lineas = { ara: '', laila: '', lolo: '', ...(v.lineas || {}) };
  // Por defecto: VENTAS ARA (…6185772) para ARA y TUTU MATCH (…2485401) para Laila
  const ses = wa.list().filter(s => !s.red);
  const por = (fin) => ses.find(s => String(s.phone || '').endsWith(fin))?.id || '';
  if (!c.lineas.ara) c.lineas.ara = por('3516185772');
  if (!c.lineas.laila) c.lineas.laila = por('3512485401');
  if (!c.lineas.lolo) c.lineas.lolo = por('3517673090');   // LOLO CONSIGNA
  if (!c.secreto) { c.secreto = crypto.randomBytes(12).toString('hex'); q.setSetting.run('kommo_bot', JSON.stringify({ ...v, secreto: c.secreto })); }
  return c;
}
export function saveConfig(b = {}) {
  const c = getConfig();
  if (b.enabled !== undefined) c.enabled = !!b.enabled;
  if (['arm', 'kommo'].includes(b.modo)) c.modo = b.modo;
  if (b.lineas) for (const l of ['ara', 'laila', 'lolo']) if (b.lineas[l] !== undefined) c.lineas[l] = String(b.lineas[l] || '');
  q.setSetting.run('kommo_bot', JSON.stringify(c));
  return c;
}
const lineaDe = (sid, c = getConfig()) => (c.lineas.ara === sid ? 'ara' : c.lineas.laila === sid ? 'laila' : c.lineas.lolo === sid ? 'lolo' : null);
// ¿Este celular atiende por Kommo? (entonces ARA/Laila no le contestan por WhatsApp Web, solo por Kommo)
export function activo(sid) {
  if (!TOKEN() || !sid) return false;
  const c = getConfig();
  return c.enabled && !!lineaDe(sid, c);
}
// ¿El celular está vinculado y recibiendo en el ARM?
export function armAndando(sid) {
  const s = wa.list().find(x => x.id === sid);
  return !!s && s.status === 'open' && !s.sordo;
}
// ¿Ahora mismo este celular contesta por Kommo? (modo solo Kommo, o ARM primero con el celular caído)
export function porKommo(sid) {
  if (!activo(sid)) return false;
  return getConfig().modo === 'kommo' || !armAndando(sid);
}
// ¿Hay una respuesta por Kommo en curso para este chat? (entonces lo que mande el bot va como texto por Kommo)
export function enCurso(sid, jid) {
  const p = pend.get(k(sid, jid));
  return !!p && Date.now() - p.at < VENCE_MS;
}
// Mensajes ya atendidos por Kommo mientras el ARM estaba caído: cuando el celular se reconecta,
// WhatsApp Web los vuelve a entregar y no hay que contestarlos dos veces.
const atendidos = new Map();   // sid|jid -> ms del último mensaje atendido por Kommo
export function yaAtendido(sid, jid, ts) {
  const t = atendidos.get(k(sid, jid));
  return !!t && ts * 1000 <= t + 5000;
}
export const urls = () => { const c = getConfig(); return Object.fromEntries(['ara', 'laila', 'lolo'].map(l => [l, `${URL_BASE()}/kommo/bot/${l}/${c.secreto}`])); };
export const secretoOk = (s) => { const c = getConfig(); return !!s && s.length === c.secreto.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(c.secreto)); };

// ---------------- Kommo API: teléfono y nombre del cliente a partir del lead ----------------
async function kommo(ruta) {
  const r = await fetch(`${process.env.KOMMO_API_URL || 'https://' + SUB() + '.kommo.com/api/v4'}/${ruta}`, { headers: { Authorization: 'Bearer ' + TOKEN() }, signal: AbortSignal.timeout(15000) });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Kommo ${r.status}: ${j.title || j.detail || 'error'}`);
  return j;
}
export function normalizarTel(t) {
  let d = String(t || '').replace(/\D/g, '').replace(/^0+/, '');
  if (!d) return '';
  if (d.startsWith('549') && d.length === 13) return d;
  if (d.startsWith('54') && d.length === 12) return '549' + d.slice(2);
  if (d.length === 10) return '549' + d;
  return d;
}
async function contactoDeLead(leadId) {
  const ya = st.lead.get(leadId);
  if (ya?.telefono && ya.at > Date.now() - 7 * 86400 * 1000) return ya;
  const lead = await kommo(`leads/${leadId}?with=contacts`);
  const cs = lead?._embedded?.contacts || [];
  const cid = (cs.find(c => c.is_main) || cs[0])?.id;
  let tel = '', nombre = lead?.name || '';
  if (cid) {
    const c = await kommo(`contacts/${cid}`);
    nombre = c.name || nombre;
    const campo = (c.custom_fields_values || []).find(f => f.field_code === 'PHONE');
    tel = normalizarTel(campo?.values?.[0]?.value);
  }
  st.leadSet.run(leadId, tel, nombre, cid || null, Date.now());
  return { telefono: tel, nombre, contacto_id: cid };
}

// ---------------- Pendientes: a dónde mandar la respuesta de cada chat ----------------
const pend = new Map();      // sid|jid -> { returnUrl, at, partes: [], timer, linea, lead }
const ecos = new Map();      // sid|jid -> [{ t, at }]  textos que mandamos por Kommo (vuelven como "eco" al celular)
const k = (sid, jid) => sid + '|' + jid;

// Si el bot manda algo a un chat que tiene una return_url vigente, va por Kommo
export function desvio(sid, jid, byBot) {
  if (!byBot || !activo(sid)) return null;
  const p = pend.get(k(sid, jid));
  return p && Date.now() - p.at < VENCE_MS ? handler : null;
}
const limpioEco = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 200);
export function esEco(sid, jid, texto) {
  const l = (ecos.get(k(sid, jid)) || []).filter(e => Date.now() - e.at < 15 * 60 * 1000);
  ecos.set(k(sid, jid), l);
  const t = limpioEco(texto);
  const es = !!t && l.some(e => e.t === t || e.t.includes(t) || t.includes(e.t));
  // El mensaje real ya está en el chat: se borra la copia que guardamos al mandarlo por Kommo (si no, se ve dos veces)
  if (es) try {
    const copias = db.prepare(`SELECT id, text FROM messages WHERE session_id = ? AND jid = ? AND id LIKE 'kb_%' AND ts > ?`).all(sid, jid, now() - 900);
    for (const c of copias) if (limpioEco(c.text) === t || limpioEco(c.text).includes(t) || t.includes(limpioEco(c.text))) {
      db.prepare('DELETE FROM messages WHERE session_id = ? AND id = ?').run(sid, c.id);
      wa.emit('refresh', { sessionId: sid });
    }
  } catch {}
  return es;
}

function guardarSalida(sid, jid, texto) {
  const id = 'kb_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
  const row = { session_id: sid, jid, id, from_me: 1, ts: now(), type: 'text', text: texto, sender_name: null, media_file: null, media_mime: null, file_name: null, seconds: null, ptt: 0, status: 2, by_bot: 1, raw: '{}' };
  q.insertMsg.run(row);
  q.upsertChat.run({ session_id: sid, jid, name: null, is_group: 0, last_ts: row.ts, last_preview: texto.slice(0, 120), last_from_me: 1, unread: 0 });
  wa.emit('message', { message: row, chat: { ...q.getChat.get(sid, jid), session_name: q.getSession.get(sid)?.name } });
  return row;
}
function encolar(sid, jid, texto) {
  const p = pend.get(k(sid, jid));
  if (!p || !texto) return null;
  p.partes.push(String(texto).trim());
  clearTimeout(p.timer);
  p.timer = setTimeout(() => enviar(sid, jid).catch(e => console.error('🤝 Kommo bot:', e.message)), ESPERA_ENVIO);
  return guardarSalida(sid, jid, String(texto).trim());
}
async function enviar(sid, jid) {
  const p = pend.get(k(sid, jid));
  if (!p || !p.partes.length) return;
  pend.delete(k(sid, jid));                                   // cada return_url se usa una sola vez
  const message = p.partes.join('\n\n').slice(0, 4000);
  const l = ecos.get(k(sid, jid)) || [];
  for (const parte of p.partes) l.push({ t: limpioEco(parte), at: Date.now() });
  ecos.set(k(sid, jid), l);
  let ok = 0, err = null;
  for (let intento = 1; intento <= 2 && !ok; intento++) {
    try {
      const r = await fetch(p.returnUrl, { method: 'POST', headers: { ...(esDeKommo(p.returnUrl) ? { Authorization: 'Bearer ' + TOKEN() } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { message } }), signal: AbortSignal.timeout(20000) });
      if (!r.ok) { err = new Error('Kommo respondió ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 200)); if (r.status < 500) break; }
      else ok = 1;
    } catch (e) { err = e; }
    if (!ok && intento === 1) await new Promise(r => setTimeout(r, 3000));
  }
  st.log.run(Date.now(), p.linea, p.lead, jid, null, message.slice(0, 1000), ok, ok ? null : err?.message || 'error');
  if (ok) console.log(`🤝 Kommo (${p.linea}): respuesta enviada al lead ${p.lead}`);
  else console.error(`🤝 Kommo (${p.linea}): no pude mandar la respuesta del lead ${p.lead}:`, err?.message);
}

// Lo que el bot "manda" mientras hay una return_url vigente
const handler = {
  async sendText(sid, jid, text) { return encolar(sid, jid, text); },
  async sendFile(sid, jid, buf, mime, nombre, caption) { return caption ? encolar(sid, jid, caption) : null; },   // por Kommo solo va texto
  async sendVoice() { throw new Error('Por Kommo solo se puede mandar texto'); },
  async sendLocation(sid, jid, { lat, lng, nombre, direccion }) { return encolar(sid, jid, `📍 ${[nombre, direccion].filter(Boolean).join(' — ')}\nhttps://maps.google.com/?q=${lat},${lng}`); },
  async sendSticker() { return null; },
  async typing() {},
};

// ---------------- Audios y fotos ----------------
// Por Kommo el audio llega con data[message] vacío. Se recupera de dos formas:
//  a) si ClikData manda el link del archivo en el llamado (cualquier campo con una URL), se baja y se transcribe;
//  b) si el celular sigue vinculado al ARM, el mismo audio entra por WhatsApp Web: se toma ese y se transcribe.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Mensajes del cliente que entraron por WhatsApp Web. A veces WhatsApp los manda con un @lid que el ARM
// no sabe traducir al número y quedan en otro chat: se buscan también ahí y se unen al chat del número.
async function entrantes(sid, jid, desde, soloMedia = false) {
  const tipo = soloMedia ? ` AND type IN ('audio','image','video','document','sticker')` : '';
  const sel = (j) => db.prepare(`SELECT * FROM messages WHERE session_id = ? AND jid = ? AND from_me = 0 AND ts > ?${tipo} ORDER BY ts DESC`).all(sid, j, desde);
  let rs = sel(jid);
  if (rs.length || !jid.endsWith('@s.whatsapp.net')) return rs;
  let lid = await wa.lidDe(sid, jid);
  if (!lid) {
    // Sin traducción: si en ese momento escribió un único chat @lid sin número, es este cliente
    const l = db.prepare(`SELECT DISTINCT jid FROM messages WHERE session_id = ? AND from_me = 0 AND ts > ? AND jid LIKE '%@lid' AND jid NOT LIKE 'kommo%'`).all(sid, desde);
    if (l.length === 1) lid = l[0].jid;
  }
  if (!lid || !sel(lid).length) return rs;
  unirLid(sid, lid, jid);
  return sel(jid);
}
function unirLid(sid, lid, pn) {
  try {
    db.prepare('INSERT INTO lid_map (lid, pn, at) VALUES (?,?,?) ON CONFLICT(lid) DO UPDATE SET pn = excluded.pn, at = excluded.at').run(lid, pn, Date.now());
    db.prepare('UPDATE messages SET jid = ? WHERE session_id = ? AND jid = ?').run(pn, sid, lid);
    const ch = q.getChat.get(sid, lid);
    if (ch) {
      q.upsertChat.run({ session_id: sid, jid: pn, name: ch.name || null, is_group: 0, last_ts: ch.last_ts, last_preview: ch.last_preview, last_from_me: ch.last_from_me, unread: ch.unread || 0 });
      db.prepare('DELETE FROM chats WHERE session_id = ? AND jid = ?').run(sid, lid);
    }
    console.log(`🤝 Kommo: el chat ${lid} es ${pn} — unidos`);
    wa.emit('refresh', { sessionId: sid });
  } catch (e) { console.warn('🤝 Kommo: no pude unir el chat @lid:', e.message); }
}
// El token de Kommo viaja solo a Kommo: se mira el dominio real, no si la dirección contiene la palabra.
function esDeKommo(u) { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)(kommo\.com|amocrm\.(com|ru))$/i.test(x.hostname); } catch { return false; } }
function urlsDe(o, out = []) {
  for (const [kk, v] of Object.entries(o || {})) {
    if (kk === 'return_url' || kk === 'token') continue;
    if (typeof v === 'string' && /^https?:\/\//.test(v)) out.push(v);
    else if (v && typeof v === 'object') urlsDe(v, out);
  }
  return out;
}
const TIPO = (mime) => (/^audio\//.test(mime) ? 'audio' : /^image\//.test(mime) ? 'image' : /^video\//.test(mime) ? 'video' : 'document');
async function transcribir(sid, row) {
  if (row?.type !== 'audio' || row.text) return row;
  try { const ara = (await import('./ara.js')).default; await ara.transcribe(sid, row); } catch (e) { console.warn('🤝 Kommo: no pude transcribir el audio:', e.message); }
  return q.getMsg.get(sid, row.id) || row;
}
async function mediaDelMensaje(sid, jid, body, leadId) {
  // a) Link del archivo en el llamado de Kommo
  for (const url of urlsDe(body)) {
    try {
      const r = await fetch(url, { headers: esDeKommo(url) ? { Authorization: 'Bearer ' + TOKEN() } : {}, signal: AbortSignal.timeout(30000) });
      if (!r.ok) continue;
      const mime = (r.headers.get('content-type') || '').split(';')[0] || 'application/octet-stream';
      if (/json|html/.test(mime)) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      const row = { session_id: sid, jid, id: `kin_${leadId}_${Date.now()}`, from_me: 0, ts: now(), type: TIPO(mime), text: null, sender_name: null, media_file: null, media_mime: mime, file_name: null, seconds: null, ptt: 0, status: 0, by_bot: 0, raw: JSON.stringify({ kommo: { lead: leadId, url } }) };
      q.insertMsg.run(row);
      await wa.storeMedia(sid, row, buf);
      return transcribir(sid, q.getMsg.get(sid, row.id));
    } catch (e) { console.warn('🤝 Kommo: no pude bajar el archivo del mensaje:', e.message); }
  }
  // b) El mismo mensaje entró por WhatsApp Web (puede tardar unos segundos)
  for (let i = 0; i < 6; i++) {
    const row = (await entrantes(sid, jid, now() - 240, true))[0];
    if (row) return transcribir(sid, row);
    await sleep(3000);
  }
  return null;
}

// ---------------- Entrada: el Salesbot nos manda el mensaje del cliente ----------------
export async function recibir(linea, body = {}) {
  const c = getConfig();
  const leadId = parseInt(body['data[lead]'] ?? body.data?.lead) || null;
  const texto = String(body['data[message]'] ?? body.data?.message ?? '').trim();
  const returnUrl = body.return_url;
  const sid = c.lineas[linea];
  const falla = (e) => { st.log.run(Date.now(), linea, leadId, null, texto.slice(0, 500), null, 0, e); console.error(`🤝 Kommo (${linea}): ${e}`); };
  if (!returnUrl || !leadId) return falla('llegó sin return_url o sin lead');
  if (!sid) return falla(`no está elegido el celular de la línea ${linea} (Derivación → Kommo)`);
  if (!c.enabled) return falla('el bot por Kommo está apagado');
  let cont = {};
  try { cont = await contactoDeLead(leadId); } catch (e) { console.error('🤝 Kommo: no pude leer el contacto del lead', leadId, e.message); }
  const jid = cont.telefono ? cont.telefono + '@s.whatsapp.net' : `kommo${leadId}@lid`;
  // ARM primero: si el celular está andando, el mismo mensaje entra por WhatsApp Web y ARA/Laila contestan por ahí
  // (con audio, fotos, etc.). Se espera a verlo llegar; si no llega (celular sordo), se atiende por Kommo.
  if (c.modo === 'arm' && cont.telefono && armAndando(sid)) {
    const desde = now() - 180;
    for (let i = 0; i < 12; i++) {
      if ((await entrantes(sid, jid, desde)).length) {
        st.log.run(Date.now(), linea, leadId, jid, (texto || '[audio/foto]').slice(0, 500), 'atendido por el ARM', 1, null);
        return console.log(`🤝 Kommo (${linea}): lead ${leadId} — lo atiende el ARM (celular conectado)`);
      }
      await sleep(3000);
    }
    console.warn(`🤝 Kommo (${linea}): el mensaje del lead ${leadId} no llegó por WhatsApp Web — se atiende por Kommo`);
  }
  atendidos.set(k(sid, jid), Date.now());
  // Si había una respuesta sin mandar de antes, se manda junto con esta
  const viejo = pend.get(k(sid, jid));
  if (viejo) clearTimeout(viejo.timer);
  pend.set(k(sid, jid), { returnUrl, at: Date.now(), partes: viejo && Date.now() - viejo.at < VENCE_MS ? viejo.partes : [], timer: null, linea, lead: leadId });
  if (cont.nombre) q.upsertContact.run({ session_id: sid, jid, name: cont.nombre });
  // Si el mismo mensaje ya entró por WhatsApp (el celular sigue vinculado al ARM), se usa ese y no se duplica
  const tx = texto || '[El cliente mandó un audio, una foto o algo sin texto que no llega por Kommo. Pedile con amabilidad que te lo escriba.]';
  let row = st.recientes.all(sid, jid, now() - 300).find(m => texto && String(m.text || '').trim() === texto);
  if (row) row = q.getMsg.get(sid, row.id);
  // Sin texto: audio o foto. Se busca el archivo (link de Kommo o el mismo mensaje por WhatsApp Web) y el audio se transcribe
  if (!row && !texto) {
    row = await mediaDelMensaje(sid, jid, body, leadId);
    if (row) {
      q.upsertChat.run({ session_id: sid, jid, name: cont.nombre || null, is_group: 0, last_ts: row.ts, last_preview: (row.type === 'audio' ? '🎤 ' : '📷 ') + String(row.text || '').slice(0, 100), last_from_me: 0, unread: 1 });
      console.log(`🤝 Kommo (${linea}): ${row.type === 'audio' ? 'audio' : 'archivo'} del lead ${leadId}${row.text ? ' transcripto' : ''}`);
    }
  }
  if (!row) {
    row = { session_id: sid, jid, id: `kin_${leadId}_${Date.now()}`, from_me: 0, ts: now(), type: 'text', text: tx, sender_name: null, media_file: null, media_mime: null, file_name: null, seconds: null, ptt: 0, status: 0, by_bot: 0, raw: JSON.stringify({ kommo: { lead: leadId } }) };
    q.insertMsg.run(row);
    q.upsertChat.run({ session_id: sid, jid, name: cont.nombre || null, is_group: 0, last_ts: row.ts, last_preview: tx.slice(0, 120), last_from_me: 0, unread: 1 });
  }
  st.log.run(Date.now(), linea, leadId, jid, tx.slice(0, 500), null, 1, null);
  console.log(`🤝 Kommo (${linea}): mensaje del lead ${leadId}${cont.nombre ? ' (' + cont.nombre + ')' : ''}`);
  const { raw, ...pub } = row;
  wa.emit('message', { message: { ...pub, viaKommo: true, ts: now() }, chat: { ...q.getChat.get(sid, jid), session_name: q.getSession.get(sid)?.name } });
}

export function estado() {
  const c = getConfig();
  return {
    token: !!TOKEN(), subdominio: SUB(), enabled: c.enabled, modo: c.modo, lineas: c.lineas, urls: urls(),
    arm: Object.fromEntries(['ara', 'laila', 'lolo'].map(l => [l, c.lineas[l] ? armAndando(c.lineas[l]) : null])),
    sesiones: wa.list().filter(s => !s.red).map(s => ({ id: s.id, name: s.name, phone: s.phone })),
    log: st.logUlt.all(c.lineas.ara || '', 30),
  };
}

export function startKommoBot() {
  wa.salidaKommo = desvio;
  const c = getConfig();
  console.log(TOKEN() ? `🤝 Kommo bot: ${c.enabled ? 'prendido' : 'apagado'} · ARA → ${q.getSession.get(c.lineas.ara)?.name || 'sin celular'} · Laila → ${q.getSession.get(c.lineas.laila)?.name || 'sin celular'} · Lolo → ${q.getSession.get(c.lineas.lolo)?.name || 'sin celular'}` : '🤝 Kommo bot: falta la variable KOMMO_TOKEN');
}
