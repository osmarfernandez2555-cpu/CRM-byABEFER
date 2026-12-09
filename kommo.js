// AVISO DE DERIVACIÓN A KOMMO (instrucciones de ClikData, 09/12/2026)
// Los números donde trabajan ARA y Laila ahora están en Kommo. Cuando el bot termina de trabajar un lead
// (lo deriva a un asesor o deja la visita agendada, con toda la info), se avisa a Kommo con un POST y Kommo
// mueve el lead a la columna de la línea ("ara" o "laila") y le asigna el comercial.
// Las claves (una por línea) van SOLO en variables de Railway: KOMMO_CLAVE_ARA y KOMMO_CLAVE_LAILA.
import db, { q } from './db.js';
import { agenteDe } from './agentes.js';
import { datosCompletos } from './ruthina-sync.js';
import { linkConversacion } from './conversacion.js';
import { resumenConversacion } from './derivacion.js';

const URL = () => process.env.KOMMO_WEBHOOK_URL || 'https://vps-5340095-x.dattaweb.com/webhook/wam-derivacion-bot';
const EMPRESA = () => process.env.KOMMO_EMPRESA || 'admtutuautomotores';
const clave = (linea) => process.env['KOMMO_CLAVE_' + linea.toUpperCase()] || '';
export const configurado = () => ({ ara: !!clave('ara'), laila: !!clave('laila') });

db.exec(`CREATE TABLE IF NOT EXISTS kommo_avisos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, jid TEXT, linea TEXT, telefono TEXT, motivo TEXT,
  ok INTEGER, accion TEXT, lead_id TEXT, error TEXT, at INTEGER)`);
const st = {
  add: db.prepare('INSERT INTO kommo_avisos (session_id, jid, linea, telefono, motivo, ok, accion, lead_id, error, at) VALUES (?,?,?,?,?,?,?,?,?,?)'),
  reciente: db.prepare('SELECT 1 FROM kommo_avisos WHERE session_id = ? AND jid = ? AND ok = 1 AND at > ?'),
  ultimos: db.prepare(`SELECT k.*, c.name FROM kommo_avisos k LEFT JOIN chats c ON c.session_id = k.session_id AND c.jid = k.jid ORDER BY k.id DESC LIMIT ?`),
};

const limpio = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
function telefonoDe(sid, jid) {
  if (jid?.endsWith('@s.whatsapp.net')) return jid.split('@')[0];
  // chats @lid: WhatsApp no da el número; se usa el "Número de contacto" de Info lead si está cargado
  let info = {}; try { info = JSON.parse(db.prepare('SELECT data FROM lead_info WHERE session_id = ? AND jid = ?').get(sid, jid)?.data || '{}'); } catch {}
  let d = String(info.telefono || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10) d = '549' + d; else if (d.startsWith('54') && !d.startsWith('549')) d = '549' + d.slice(2);
  return d.length >= 12 ? d : '';
}

// Nota para el comercial: lo que el bot le tomó al cliente (hasta 4000 caracteres)
async function armarNota(sid, jid, motivo) {
  const L = q.getLead.get(sid, jid) || {};
  let info = {}; try { info = JSON.parse(db.prepare('SELECT data FROM lead_info WHERE session_id = ? AND jid = ?').get(sid, jid)?.data || '{}'); } catch {}
  const { lineas } = datosCompletos(sid, jid);
  // Resumen de la charla hecho por la IA (sin asteriscos de WhatsApp) y link para ver la conversación completa
  const resumen = String(await resumenConversacion(sid, jid).catch(() => '') || '').replace(/\*/g, '');
  const p = [
    `🤖 Lead trabajado por ${agenteDe(sid) === 'laila' ? 'Laila' : 'ARA'} (WhatsApp ${q.getSession.get(sid)?.name || ''})`,
    motivo && `Motivo: ${limpio(motivo)}`,
    limpio(L.interes) && `Interés: ${limpio(L.interes)}`,
    (limpio(info.auto_busca) || limpio(L.vehiculo_interes)) && `Busca: ${limpio(info.auto_busca) || limpio(L.vehiculo_interes)}`,
    (limpio(info.permuta_detalle) || limpio(L.usado_entrega)) && `Entrega / vende: ${limpio(info.permuta_detalle) || limpio(L.usado_entrega)}`,
    (limpio(info.tipo_operacion) || limpio(L.financiacion)) && `Pago: ${limpio(info.tipo_operacion) || limpio(L.financiacion)}`,
    limpio(L.presupuesto) && `Presupuesto: ${limpio(L.presupuesto)}`,
    limpio(info.dni) && `DNI: ${limpio(info.dni)}`, limpio(info.dni_garante) && `DNI garante: ${limpio(info.dni_garante)}`,
    ...lineas,
    limpio(L.notas) && `Notas: ${limpio(L.notas)}`,
  ].filter(Boolean);
  const link = `Conversación completa: ${linkConversacion(sid, jid)}`;
  const cuerpo = resumen ? [p[0], p[1], '', resumen, '', ...lineas].filter(x => x !== undefined && x !== false) : p;
  return (cuerpo.join('\n').slice(0, 3800) + '\n\n' + link).slice(0, 4000);
}

async function llamar(linea, body) {
  const r = await fetch(URL(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-clave': clave(linea) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (r.status >= 400) { const e = new Error(j.error || 'HTTP ' + r.status); e.http = r.status; throw e; }
  return j;
}

// Avisar a Kommo que el lead ya está trabajado. Un aviso por derivación (si se repite en 15 min, no se manda de nuevo).
export async function avisarDerivacion(sid, jid, { motivo = '', nombre = '' } = {}) {
  const linea = agenteDe(sid) === 'laila' ? 'laila' : 'ara';
  if (!clave(linea)) { console.warn(`📨 Kommo: falta la variable KOMMO_CLAVE_${linea.toUpperCase()} (no se avisó la derivación)`); return { ok: false, error: 'sin clave' }; }
  if (st.reciente.get(sid, jid, Date.now() - 15 * 60 * 1000)) return { ok: true, accion: 'ya_avisado' };
  const telefono = telefonoDe(sid, jid);
  if (!telefono) { st.add.run(sid, jid, linea, '', motivo, 0, 'error', null, 'sin teléfono del cliente', Date.now()); console.warn('📨 Kommo: el cliente no tiene teléfono visible, no se pudo avisar'); return { ok: false, error: 'sin teléfono' }; }
  const L = q.getLead.get(sid, jid) || {};
  const body = { empresa: EMPRESA(), linea, telefono, nombre: limpio(L.nombre) || limpio(nombre) || limpio(q.getChat.get(sid, jid)?.name) || undefined, nota: await armarNota(sid, jid, motivo) };
  let res = null, err = null;
  for (let intento = 1; intento <= 2; intento++) {
    try { res = await llamar(linea, body); err = null; break; }
    catch (e) { err = e; if (e.http) break; if (intento === 1) await new Promise(r => setTimeout(r, 3000)); }   // error de red: se reintenta una vez
  }
  const ok = !!res?.ok;
  st.add.run(sid, jid, linea, telefono, String(motivo).slice(0, 300), ok ? 1 : 0, res?.accion || 'error', res?.lead_id != null ? String(res.lead_id) : null, err?.message || (ok ? null : 'Kommo no aceptó el cambio'), Date.now());
  if (ok) console.log(`📨 Kommo: ${body.nombre || telefono} → columna ${linea} (${res.accion}, lead ${res.lead_id})`);
  else console.error(`📨 Kommo: no se pudo avisar ${telefono}:`, err?.message || 'Kommo no aceptó el cambio');
  return res || { ok: false, error: err?.message };
}

export function estado() { return { url: URL(), empresa: EMPRESA(), lineas: configurado(), avisos: st.ultimos.all(30) }; }
