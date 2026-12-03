// ORÍGENES DE LEAD: de dónde vino cada conversación (campaña, web, Tutu Market, Instagram, referido…).
// - La lista la edita el admin (nombre, color y palabras clave).
// - Se detecta sola en los primeros mensajes del cliente:
//     1) Si escribió desde un anuncio de Facebook/Instagram (click-to-WhatsApp), WhatsApp manda los datos
//        del anuncio: queda como "Campaña" con el título del anuncio.
//     2) Si no, se buscan las palabras clave de cada origen en lo que escribió ("vi en Tutu Market", etc.).
// - Una persona siempre puede cambiarlo a mano; lo que se puso a mano nunca lo pisa la detección.
import db, { q } from './db.js';
import { BufferJSON } from 'baileys';
import { EventEmitter } from 'events';
export const eventos = new EventEmitter();

db.exec(`CREATE TABLE IF NOT EXISTS chat_origen (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, origen TEXT NOT NULL, detalle TEXT, auto INTEGER DEFAULT 0,
  updated_at INTEGER, updated_by TEXT, PRIMARY KEY (session_id, jid))`);

export const COLORES = ['green', 'blue', 'violet', 'amber', 'red', 'gray', 'teal', 'rose'];
export const DEFAULTS = [
  { id: 'campana', nombre: 'Campaña', color: 'violet', palabras: '' },
  { id: 'web', nombre: 'Web Tutu', color: 'blue', palabras: 'tutuautomotores.com, vi en la web, vi en la página, desde la web' },
  { id: 'market', nombre: 'Tutu Market', color: 'teal', palabras: 'tutu market, vi en tutu market' },
  { id: 'instagram', nombre: 'Instagram', color: 'rose', palabras: 'instagram, vi en insta, por insta' },
  { id: 'facebook', nombre: 'Facebook', color: 'blue', palabras: '' },
  { id: 'marketplace', nombre: 'Marketplace', color: 'amber', palabras: 'marketplace, vi en face, facebook' },
  { id: 'referido', nombre: 'Referido', color: 'green', palabras: 'me pasaron tu número, me recomendaron, me pasó tu contacto, referido' },
  { id: 'otro', nombre: 'Otro', color: 'gray', palabras: '' },
];

export function getOrigenes() {
  try { const v = JSON.parse(q.getSetting.get('origenes')?.value || 'null'); return Array.isArray(v) && v.length ? v : DEFAULTS; } catch { return DEFAULTS; }
}
export function saveOrigenes(lista) {
  const vistos = new Set(), out = [];
  for (const e of (Array.isArray(lista) ? lista : []).slice(0, 30)) {
    const nombre = String(e?.nombre || '').trim().slice(0, 40);
    if (!nombre) continue;
    let id = String(e.id || '').trim() || nombre.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'origen';
    while (vistos.has(id)) id += '-2';
    vistos.add(id);
    out.push({ id, nombre, color: COLORES.includes(e.color) ? e.color : 'gray', palabras: String(e.palabras || '').slice(0, 400) });
  }
  if (!out.length) throw new Error('Tiene que quedar al menos un origen');
  // Los chats con un origen que se borró quedan sin origen
  for (const viejo of getOrigenes()) if (!vistos.has(viejo.id)) db.prepare('DELETE FROM chat_origen WHERE origen = ?').run(viejo.id);
  q.setSetting.run('origenes', JSON.stringify(out));
  return out;
}

const st = {
  get: db.prepare('SELECT * FROM chat_origen WHERE session_id = ? AND jid = ?'),
  set: db.prepare(`INSERT INTO chat_origen (session_id, jid, origen, detalle, auto, updated_at, updated_by) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(session_id, jid) DO UPDATE SET origen = excluded.origen, detalle = excluded.detalle, auto = excluded.auto, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
  del: db.prepare('DELETE FROM chat_origen WHERE session_id = ? AND jid = ?'),
  entrantes: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND jid = ? AND from_me = 0'),
};
export const origenDe = (sid, jid) => st.get.get(sid, jid) || null;

export function asignar(sid, jid, origen, { detalle = null, auto = false, quien = null } = {}) {
  if (origen && !getOrigenes().some(o => o.id === origen)) throw new Error('Ese origen no existe');
  const t = Math.floor(Date.now() / 1000);
  if (origen) st.set.run(sid, jid, origen, detalle ? String(detalle).slice(0, 160) : null, auto ? 1 : 0, t, quien);
  else st.del.run(sid, jid);
  const d = { session_id: sid, jid, origen: origen || null, origen_detalle: detalle || null, origen_auto: auto ? 1 : 0 };
  eventos.emit('origen', d);
  return d;
}

// Datos del anuncio (click-to-WhatsApp) dentro del mensaje, si vino de una campaña
export function datosAnuncio(message) {
  if (!message || typeof message !== 'object') return null;
  for (const v of Object.values(message)) {
    const ci = v && typeof v === 'object' ? v.contextInfo : null;
    if (!ci) continue;
    const ad = ci.externalAdReply || null;
    const fuente = String(ci.conversionSource || ci.entryPointConversionSource || '').toLowerCase();
    const app = String(ad?.sourceApp || ci.entryPointConversionApp || '').toLowerCase();
    const esAnuncio = !!ad && (String(ad.sourceType || '').toLowerCase() === 'ad' || ad.showAdAttribution || ad.ctwaClid || ad.sourceId) || /ad|ctwa/.test(fuente);
    if (!esAnuncio) continue;
    const titulo = String(ad?.title || ad?.body || '').replace(/\s+/g, ' ').trim();
    const red = /insta/.test(app + ' ' + String(ad?.sourceUrl || '')) ? 'Instagram' : /face|fb/.test(app + ' ' + String(ad?.sourceUrl || '')) ? 'Facebook' : '';
    return { titulo, red, url: ad?.sourceUrl || '' };
  }
  return null;
}

const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
// Se llama con cada mensaje entrante del cliente (row de la tabla messages)
export function detectar(row) {
  try {
    if (!row || row.from_me || !/@(s\.whatsapp\.net|lid)$/.test(row.jid || '')) return null;
    const previo = origenDe(row.session_id, row.jid);
    if (previo && !previo.auto) return null;                     // lo puso una persona: no se toca
    if (previo && previo.origen === 'campana') return null;       // ya quedó la campaña
    const lista = getOrigenes();
    let raw = null; try { raw = JSON.parse(row.raw || q.getMsg.get(row.session_id, row.id)?.raw || '{}', BufferJSON.reviver); } catch {}
    const ad = datosAnuncio(raw?.message);
    if (ad) {
      const camp = lista.find(o => o.id === 'campana') || lista.find(o => /campa|anunc|meta|ads/i.test(o.nombre));
      if (camp) return asignar(row.session_id, row.jid, camp.id, { detalle: [ad.titulo, ad.red && 'vía ' + ad.red].filter(Boolean).join(' · ') || 'Anuncio', auto: true, quien: 'automático' });
    }
    if (previo) return null;
    // Palabras clave: solo en los primeros mensajes del cliente
    if (st.entrantes.get(row.session_id, row.jid).n > 3) return null;
    const txt = norm(row.text);
    if (!txt) return null;
    for (const o of lista) {
      const pals = String(o.palabras || '').split(',').map(norm).map(x => x.trim()).filter(x => x.length >= 3);
      const hit = pals.find(p => txt.includes(p));
      if (hit) return asignar(row.session_id, row.jid, o.id, { detalle: `detectado: "${hit}"`, auto: true, quien: 'automático' });
    }
  } catch (e) { console.error('Origen:', e.message); }
  return null;
}
