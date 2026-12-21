// Aprobación de cierres de venta (web "Cierre de venta TUTU" → ARM → WhatsApp)
// 1) La web manda el cierre terminado (resumen + PDF) a POST /api/externo/cierre con la clave CIERRE_ARM_KEY.
// 2) El ARM lo manda por WhatsApp a Abel y a Adrián desde el celular de los avisos (el del Vigilante).
// 3) Cuando Adrián contesta "ok" (citando el cierre o no), el ARM avisa a los números de "aprobado".
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db, { q, DATA_DIR } from './db.js';
import wa from './wa.js';
import { sesionEmisora } from './vigilante.js';

const KEY = () => (process.env.CIERRE_ARM_KEY || '').trim();
const ENVIAR_A = () => (process.env.CIERRE_ENVIAR_A || '3704415138,3513454412').split(',').map(s => s.trim()).filter(Boolean);
const APRUEBA = () => (process.env.CIERRE_APRUEBA || '3513454412').replace(/\D/g, '');
const AVISAR_OK = () => (process.env.CIERRE_AVISAR_OK || '3704415138,3517452616').split(',').map(s => s.trim()).filter(Boolean);
const OK = /^\s*(ok+|okey|okay|oka|ok\s*dale|dale\s*ok)\s*[.!👍✅]*\s*$|^\s*[👍✅]+\s*$/i;
const DIR_PDF = () => path.join(DATA_DIR, 'cierres');
const pdfDe = (id) => path.join(DIR_PDF(), id + '.pdf');
const now = () => Math.floor(Date.now() / 1000);
const dig = (s) => String(s || '').replace(/\D/g, '');
const mismoNum = (a, b) => { a = dig(a); b = dig(b); return a && b && a.slice(-10) === b.slice(-10); };

db.exec(`CREATE TABLE IF NOT EXISTS cierres_aprobacion (
  cierre_id TEXT PRIMARY KEY,
  resumen TEXT,
  hash TEXT,
  sesion TEXT,
  msg_ids TEXT,
  enviado_at INTEGER,
  aprobado_at INTEGER,
  avisos INTEGER DEFAULT 0
)`);
const st = {
  get: db.prepare('SELECT * FROM cierres_aprobacion WHERE cierre_id = ?'),
  guardar: db.prepare(`INSERT INTO cierres_aprobacion (cierre_id, resumen, hash, sesion, msg_ids, enviado_at, aprobado_at, avisos)
    VALUES (@cierre_id, @resumen, @hash, @sesion, @msg_ids, @enviado_at, NULL, 0)
    ON CONFLICT(cierre_id) DO UPDATE SET resumen = excluded.resumen, hash = excluded.hash, sesion = excluded.sesion,
      msg_ids = excluded.msg_ids, enviado_at = excluded.enviado_at, aprobado_at = NULL`),
  pendientes: db.prepare('SELECT * FROM cierres_aprobacion WHERE aprobado_at IS NULL AND enviado_at > ? ORDER BY enviado_at DESC, rowid DESC'),
  aprobar: db.prepare('UPDATE cierres_aprobacion SET aprobado_at = ? WHERE cierre_id = ? AND aprobado_at IS NULL'),
};

export const configurado = () => !!KEY();
export function claveOk(k) {
  const a = Buffer.from(String(k || '')), b = Buffer.from(KEY());
  return !!KEY() && a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function jidDe(sid, numero) {
  let n = dig(numero); if (n.length === 10) n = '549' + n;
  try { return await wa.checkNumber(sid, n); } catch { return n + '@s.whatsapp.net'; }
}

// Recibe el cierre terminado desde la web
export async function recibir({ id, resumen, pdf, archivo }) {
  if (!/^[a-z0-9_-]{3,40}$/i.test(String(id || ''))) throw new Error('id de cierre inválido');
  resumen = String(resumen || '').trim().slice(0, 3000);
  if (!resumen) throw new Error('Falta el resumen del cierre');
  const hash = crypto.createHash('sha1').update(resumen).digest('hex');
  const prev = st.get.get(id);
  if (prev && prev.hash === hash) return { ok: true, repetido: true };   // se volvió a guardar sin cambios: no se reenvía
  const ses = sesionEmisora();
  if (!ses) throw new Error('No encuentro el celular que manda los avisos (el del Vigilante)');
  if (ses.status !== 'open') throw new Error(`El celular ${ses.name} no está conectado`);
  const actualizado = !!prev;
  const texto = `🧾 *${actualizado ? 'CIERRE ACTUALIZADO' : 'NUEVO CIERRE DE VENTA'}*\n\n${resumen}\n\n👉 Adrián: respondé *ok* a este mensaje para aprobarlo.`;
  const buf = pdf ? Buffer.from(String(pdf), 'base64') : null;
  // Se guarda el PDF para mandarlo después, cuando Adrián apruebe, a los que no lo recibieron
  if (buf?.length) { try { fs.mkdirSync(DIR_PDF(), { recursive: true }); fs.writeFileSync(pdfDe(id), buf); fs.writeFileSync(pdfDe(id) + '.nombre', archivo || `Cierre ${id}.pdf`); } catch (e) { console.warn('🧾 No pude guardar el PDF:', e.message); } }
  const ids = [];
  for (const n of ENVIAR_A()) {
    const jid = await jidDe(ses.id, n);
    if (buf && buf.length) {
      try { const r = await wa.sendFile(ses.id, jid, buf, 'application/pdf', archivo || `Cierre ${id}.pdf`, undefined, { byBot: true }); if (r?.id) ids.push(r.id); }
      catch (e) { console.warn('🧾 No pude mandar el PDF del cierre:', e.message); }
    }
    const r = await wa.sendText(ses.id, jid, texto, { byBot: true });
    if (r?.id) ids.push(r.id);
  }
  st.guardar.run({ cierre_id: id, resumen, hash, sesion: ses.id, msg_ids: JSON.stringify(ids), enviado_at: now() });
  console.log(`🧾 Cierre ${id} enviado para aprobación desde ${ses.name}`);
  return { ok: true, enviado: true, actualizado };
}

// ¿El mensaje es el "ok" de Adrián? Puede llegar como entrante al celular de los avisos, o como saliente
// desde el propio celular de Adrián conectado al ARM.
function citado(m) {
  try { const raw = JSON.parse(q.getMsg.get(m.session_id, m.id)?.raw || '{}'); const msg = raw.message || {}; for (const v of Object.values(msg)) { const id = v?.contextInfo?.stanzaId; if (id) return id; } } catch {}
  return null;
}
// El mismo "ok" llega dos veces (entra al celular de los avisos y sale del de Adrián, con el mismo id): se cuenta una
const vistos = new Set();
async function onMessage({ message: m }) {
  if (!m || !m.text || !OK.test(m.text)) return;
  if (vistos.has(m.id)) return;
  const pend = st.pendientes.all(now() - 14 * 86400);
  if (!pend.length) return;
  let deAdrian = false;
  const sesiones = wa.list();
  if (!m.from_me) {
    // Entrante al celular de los avisos: tiene que venir del número de Adrián
    if (!pend.some(p => p.sesion === m.session_id)) return;
    const c = db.prepare('SELECT jid FROM chats WHERE session_id = ? AND jid = ?').get(m.session_id, m.jid);
    let pn = null; try { pn = db.prepare('SELECT pn FROM lid_map WHERE lid = ?').get(m.jid)?.pn; } catch {}
    deAdrian = mismoNum(m.jid, APRUEBA()) || mismoNum(pn, APRUEBA()) || (c && mismoNum(c.jid, APRUEBA()));
  } else if (!m.by_bot) {
    // Saliente desde el celular de Adrián hacia el celular de los avisos
    const propia = sesiones.find(s => s.id === m.session_id);
    const emisora = sesiones.find(s => pend.some(p => p.sesion === s.id));
    deAdrian = !!propia && mismoNum(propia.phone, APRUEBA()) && !!emisora && mismoNum(m.jid, emisora.phone);
  }
  if (!deAdrian) return;
  vistos.add(m.id); if (vistos.size > 500) vistos.delete(vistos.values().next().value);
  const cita = citado(m);
  const elegido = (cita && pend.find(p => JSON.parse(p.msg_ids || '[]').includes(cita))) || pend[0];
  if (!st.aprobar.run(now(), elegido.cierre_id).changes) return;
  console.log(`✅ Adrián aprobó el cierre ${elegido.cierre_id}`);
  const ses = sesiones.find(s => s.id === elegido.sesion && s.status === 'open') || sesionEmisora();
  if (!ses || ses.status !== 'open') return console.error('🧾 No hay celular conectado para avisar la aprobación');
  const texto = `✅ *Adrián dio el ok al siguiente cierre:*\n\n${elegido.resumen}`;
  let pdf = null, nombre = `Cierre ${elegido.cierre_id}.pdf`;
  try { pdf = fs.readFileSync(pdfDe(elegido.cierre_id)); nombre = fs.readFileSync(pdfDe(elegido.cierre_id) + '.nombre', 'utf8') || nombre; } catch {}
  for (const n of AVISAR_OK()) {
    try {
      const jid = await jidDe(ses.id, n);
      // El PDF va a los que no lo recibieron con el primer aviso (por ejemplo 3517452616)
      if (pdf && !ENVIAR_A().some(x => mismoNum(x, n))) {
        try { await wa.sendFile(ses.id, jid, pdf, 'application/pdf', nombre, undefined, { byBot: true }); } catch (e) { console.warn('🧾 No pude mandar el PDF a', n, e.message); }
      }
      await wa.sendText(ses.id, jid, texto, { byBot: true });
    }
    catch (e) { console.error('🧾 No pude avisar la aprobación a', n, e.message); }
  }
}

export function startAprobaciones() {
  wa.on('message', (d) => { onMessage(d).catch(e => console.error('🧾 Aprobación de cierre:', e.message)); });
  console.log(`🧾 Aprobación de cierres: ${configurado() ? 'activa' : 'falta CIERRE_ARM_KEY'}`);
}
