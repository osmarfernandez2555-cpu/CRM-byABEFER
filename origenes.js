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
import { esDeBot, origenAgente, nombreAgente } from './agentes.js';
export const eventos = new EventEmitter();

db.exec(`CREATE TABLE IF NOT EXISTS chat_origen (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, origen TEXT NOT NULL, detalle TEXT, auto INTEGER DEFAULT 0,
  updated_at INTEGER, updated_by TEXT, PRIMARY KEY (session_id, jid))`);

export const COLORES = ['green', 'blue', 'violet', 'amber', 'red', 'gray', 'teal', 'rose'];
// Los dos de arriba son los canales de los agentes: todo chat que atiende ARA o Laila queda con su origen
// (hasta que haya un dato mejor, como un anuncio de Facebook/Instagram).
export const AGENTES = [
  { id: 'ara', nombre: 'ARA', color: 'green', palabras: '' },
  { id: 'tutumatch', nombre: 'Tutu Match', color: 'teal', palabras: '' },
];
export const DEFAULTS = [
  ...AGENTES,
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
  let v = null; try { v = JSON.parse(q.getSetting.get('origenes')?.value || 'null'); } catch {}
  if (!Array.isArray(v) || !v.length) return DEFAULTS;
  const faltan = AGENTES.filter(a => !v.some(o => o.id === a.id));   // listas guardadas antes: se suman ARA y Tutu Match
  return faltan.length ? [...faltan, ...v] : v;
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
    // Celular de ARA o Laila: el origen es el agente que lo atiende
    if (esDeBot(row.session_id)) return asignar(row.session_id, row.jid, origenAgente(row.session_id), { detalle: 'atendió ' + nombreAgente(row.session_id), auto: true, quien: 'automático' });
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

// Al arrancar: los chats de los celulares de ARA/Laila que todavía no tienen origen quedan con el del agente
export function completarOrigenes() {
  let n = 0;
  try {
    const filas = db.prepare(`SELECT c.session_id, c.jid FROM chats c LEFT JOIN chat_origen o ON o.session_id = c.session_id AND o.jid = c.jid
      WHERE o.origen IS NULL AND (c.jid LIKE '%@s.whatsapp.net' OR c.jid LIKE '%@lid') AND c.last_ts > ?`).all(Math.floor(Date.now() / 1000) - 60 * 86400);
    const t = Math.floor(Date.now() / 1000);
    for (const f of filas) {
      if (!esDeBot(f.session_id)) continue;
      st.set.run(f.session_id, f.jid, origenAgente(f.session_id), 'atendió ' + nombreAgente(f.session_id), 1, t, 'automático');
      n++;
    }
  } catch (e) { console.error('Origen:', e.message); }
  if (n) console.log(`📍 Origen: ${n} chat(s) de ARA/Laila completados con su origen`);
  return n;
}
