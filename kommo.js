// AVISO DE DERIVACIÓN A KOMMO (instrucciones de ClikData, 09/12/2026)
// Los números donde trabajan ARA y Laila ahora están en Kommo. Cuando el bot termina de trabajar un lead
// (lo deriva a un asesor o deja la visita agendada, con toda la info), se avisa a Kommo con un POST y Kommo
// mueve el lead a la columna de la línea ("ara" o "laila") y le asigna el comercial.
// Las claves (una por línea) van SOLO en variables de Railway: KOMMO_CLAVE_ARA y KOMMO_CLAVE_LAILA.
import db, { q } from './db.js';
import { agenteDe } from './agentes.js';
import { datosCompletos } from './ruthina-sync.js';

const URL = () => process.env.KOMMO_WEBHOOK_URL || 'https://vps-5340095-x.dattaweb.com/webhook/wam-derivacion-bot';
const EMPRESA = () => process.env.KOMMO_EMPRESA || 'admtutuautomotores';
const clave = (linea) => process.env['KOMMO_CLAVE_' + linea.toUpperCase()] || '';
export const configurado = () => ({ ara: !!clave('ara'), laila: !!String(process.env.KOMMO_TOKEN || '').trim(), lolo: !!clave('lolo') || !!String(process.env.KOMMO_TOKEN || '').trim() });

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
function armarNota(sid, jid, motivo) {
  const L = q.getLead.get(sid, jid) || {};
  let info = {}; try { info = JSON.parse(db.prepare('SELECT data FROM lead_info WHERE session_id = ? AND jid = ?').get(sid, jid)?.data || '{}'); } catch {}
  const { lineas } = datosCompletos(sid, jid);
  const p = [
    `🤖 Lead trabajado por ${({ laila: 'Laila', lolo: 'Lolo' })[agenteDe(sid)] || 'ARA'} (WhatsApp ${q.getSession.get(sid)?.name || ''})`,
    motivo && `Motivo: ${limpio(motivo)}`,
    limpio(L.interes) && `Interés: ${limpio(L.interes)}`,
    (limpio(info.auto_busca) || limpio(L.vehiculo_interes)) && `Busca: ${limpio(info.auto_busca) || limpio(L.vehiculo_interes)}`,
    (limpio(info.permuta_detalle) || limpio(L.usado_entrega)) && `Entrega / vende: ${limpio(info.permuta_detalle) || limpio(L.usado_entrega)}`,
    (limpio(info.tipo_operacion) || limpio(L.financiacion)) && `Pago: ${limpio(info.tipo_operacion) || limpio(L.financiacion)}`,
    limpio(L.presupuesto) && `Presupuesto: ${limpio(L.presupuesto)}`,
    limpio(info.dni) && `DNI: ${limpio(info.dni)}`, limpio(info.dni_garante) && `DNI garante: ${limpio(info.dni_garante)}`,
    ...lineas,
    limpio(info.observaciones) && `Resumen: ${limpio(info.observaciones)}`,
    limpio(L.notas) && `Notas: ${limpio(L.notas)}`,
  ].filter(Boolean);
  return p.join('\n').slice(0, 4000);
}

// ---------- Etiqueta VENDE / COMPRA en el lead (Laila) ----------
// Kommo manda cada lead a su embudo según la etiqueta (la regla la arma ClikData). Se agrega con la API de Kommo.
const API = () => process.env.KOMMO_API_URL || `https://${process.env.KOMMO_SUBDOMINIO || 'admtutuautomotores'}.kommo.com/api/v4`;
const TOKEN = () => String(process.env.KOMMO_TOKEN || '').trim();
async function kommoApi(ruta, { method = 'GET', body } = {}) {
  const r = await fetch(`${API()}/${ruta}`, { method, headers: { Authorization: 'Bearer ' + TOKEN(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Kommo ${r.status}: ${j?.title || j?.detail || JSON.stringify(j?.['validation-errors'] || j).slice(0, 200)}`);
  return j;
}
async function leadDeTelefono(telefono) {
  try { const c = db.prepare('SELECT lead_id FROM kommo_leads WHERE telefono = ? ORDER BY at DESC LIMIT 1').get(telefono); if (c?.lead_id) return c.lead_id; } catch {}
  const ultimos = String(telefono).slice(-10);
  const j = await kommoApi(`contacts?query=${encodeURIComponent(ultimos)}&with=leads&limit=5`);
  const leads = (j?._embedded?.contacts || []).flatMap(c => c._embedded?.leads || []).map(l => l.id).sort((a, b) => b - a);
  return leads[0] || null;
}
export async function etiquetarLead(leadId, telefono, etiqueta) {
  if (!TOKEN()) { console.warn('🏷️ Kommo: falta KOMMO_TOKEN en Railway, no se pudo poner la etiqueta ' + etiqueta); return false; }
  try {
    const id = leadId || await leadDeTelefono(telefono);
    if (!id) { console.warn(`🏷️ Kommo: no encontré el lead de ${telefono} para ponerle ${etiqueta}`); return false; }
    try { await kommoApi(`leads/${id}`, { method: 'PATCH', body: { tags_to_add: [{ name: etiqueta }] } }); }
    catch {   // por si la cuenta no acepta tags_to_add: se suman a las que ya tiene
      const lead = await kommoApi(`leads/${id}`);
      const tags = (lead?._embedded?.tags || []).map(t => ({ id: t.id }));
      await kommoApi(`leads/${id}`, { method: 'PATCH', body: { _embedded: { tags: [...tags, { name: etiqueta }] } } });
    }
    console.log(`🏷️ Kommo: lead ${id} etiquetado ${etiqueta}`);
    return true;
  } catch (e) { console.error(`🏷️ Kommo: no pude poner la etiqueta ${etiqueta}:`, e.message); return false; }
}

// ---------- Lolo: mover el lead a CONSIGNAS > Lolo (Bot Consigna), responsable Fabricio ----------
// Datos de ClikData (14/12/2026). Se pueden cambiar con variables de Railway sin tocar el código.
const LOLO = () => ({
  pipeline: +(process.env.KOMMO_LOLO_PIPELINE || 14933468),
  status: +(process.env.KOMMO_LOLO_STATUS || 115574732),
  usuario: +(process.env.KOMMO_LOLO_USUARIO || 11649695),
});
// Columna "VISITA CONFIRMADA" del mismo embudo (16/12/2026): ahí van los leads de Lolo con visita agendada.
// Se busca por nombre en Kommo (o se fija con KOMMO_LOLO_STATUS_VISITA en Railway).
let visitaLoloCache = null;
async function etapaVisitaLolo() {
  if (process.env.KOMMO_LOLO_STATUS_VISITA) return +process.env.KOMMO_LOLO_STATUS_VISITA;
  if (visitaLoloCache && Date.now() - visitaLoloCache.at < 3600e3) return visitaLoloCache.id;
  const p = await kommoApi(`leads/pipelines/${LOLO().pipeline}`);
  const st = (p?._embedded?.statuses || []).find(x => normTxt(x.name).includes('visita confirmada'));
  if (!st) throw new Error('no encontré la columna "Visita confirmada" en el embudo de Consignas');
  visitaLoloCache = { at: Date.now(), id: st.id };
  return st.id;
}
async function moverLeadLolo(telefono, nota, { visita = false } = {}) {
  if (!TOKEN()) throw new Error('falta KOMMO_TOKEN en Railway');
  const id = await leadDeTelefono(telefono);
  if (!id) throw new Error('no encontré el lead de ese teléfono en Kommo');
  const L = LOLO();
  const status = visita ? await etapaVisitaLolo() : L.status;
  await kommoApi(`leads/${id}`, { method: 'PATCH', body: { pipeline_id: L.pipeline, status_id: status, responsible_user_id: L.usuario } });
  if (nota) await kommoApi(`leads/${id}/notes`, { method: 'POST', body: [{ note_type: 'common', params: { text: nota } }] }).catch(e => console.warn('📨 Kommo: no pude dejar la nota:', e.message));
  return id;
}

// ---------- Laila: mover EL MISMO lead a "Derivación potable" con la etiqueta (sin crear otro) ----------
// Pedido de ClikData (14/12/2026): el aviso por webhook creaba un lead nuevo. Ahora, solo cuando Laila deriva a un
// vendedor o agenda una cita, se busca el lead que ya existe (el de la charla del Salesbot) y se lo pasa a la etapa
// "Derivación potable" con la etiqueta COMPRA, VENDE o CONSIGNA. Etapa/embudo: se buscan por nombre en Kommo
// (o se fijan con KOMMO_POTABLE_STATUS y KOMMO_POTABLE_PIPELINE en Railway).
let pipelinesCache = { at: 0, lista: [] };
const normTxt = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
async function etapaPotable(pipelineActual) {
  if (process.env.KOMMO_POTABLE_STATUS) return { status: +process.env.KOMMO_POTABLE_STATUS, pipeline: +(process.env.KOMMO_POTABLE_PIPELINE || pipelineActual) };
  if (Date.now() - pipelinesCache.at > 3600e3) {
    const j = await kommoApi('leads/pipelines');
    pipelinesCache = { at: Date.now(), lista: j?._embedded?.pipelines || [] };
  }
  const hits = [];
  for (const p of pipelinesCache.lista) for (const st of p._embedded?.statuses || []) if (normTxt(st.name).includes('derivacion potable')) hits.push({ pipeline: p.id, status: st.id, nombre: `${p.name} › ${st.name}` });
  if (!hits.length) throw new Error('no encontré la etapa "Derivación potable" en Kommo');
  return hits.find(h => h.pipeline === pipelineActual) || hits[0];
}
async function moverLeadPotable(telefono, etiqueta, nota) {
  if (!TOKEN()) throw new Error('falta KOMMO_TOKEN en Railway');
  const id = await leadDeTelefono(telefono);
  if (!id) throw new Error('no encontré el lead de ese teléfono en Kommo');
  const lead = await kommoApi(`leads/${id}`);
  const dest = await etapaPotable(lead?.pipeline_id);
  const base = { pipeline_id: dest.pipeline, status_id: dest.status };
  try { await kommoApi(`leads/${id}`, { method: 'PATCH', body: { ...base, ...(etiqueta ? { tags_to_add: [{ name: etiqueta }] } : {}) } }); }
  catch {   // por si la cuenta no acepta tags_to_add: se suman a las que ya tiene
    const tags = (lead?._embedded?.tags || []).map(t => ({ id: t.id }));
    await kommoApi(`leads/${id}`, { method: 'PATCH', body: { ...base, ...(etiqueta ? { _embedded: { tags: [...tags, { name: etiqueta }] } } : {}) } });
  }
  if (nota) await kommoApi(`leads/${id}/notes`, { method: 'POST', body: [{ note_type: 'common', params: { text: nota } }] }).catch(e => console.warn('📨 Kommo: no pude dejar la nota:', e.message));
  return { id, destino: dest.nombre || `${dest.pipeline}/${dest.status}` };
}
async function avisarLaila(sid, jid, { motivo = '', nombre = '', etiqueta = '' } = {}) {
  if (st.reciente.get(sid, jid, Date.now() - 15 * 60 * 1000)) return { ok: true, accion: 'ya_avisado' };
  const telefono = telefonoDe(sid, jid);
  if (!telefono) { st.add.run(sid, jid, 'laila', '', motivo, 0, 'error', null, 'sin teléfono del cliente', Date.now()); return { ok: false, error: 'sin teléfono' }; }
  let r = null, err = null;
  for (let intento = 1; intento <= 2 && !r; intento++) {
    try { r = await moverLeadPotable(telefono, etiqueta || 'COMPRA', armarNota(sid, jid, motivo)); err = null; }
    catch (e) { err = e; if (intento === 1) await new Promise(res => setTimeout(res, 3000)); }
  }
  st.add.run(sid, jid, 'laila', telefono, String(motivo).slice(0, 300), r ? 1 : 0, r ? 'movido' : 'error', r ? String(r.id) : null, err?.message || null, Date.now());
  if (r) console.log(`📨 Kommo: ${nombre || telefono} → ${r.destino} con etiqueta ${etiqueta || 'COMPRA'} (mismo lead ${r.id})`);
  else console.error(`📨 Kommo: no pude mover el lead de ${telefono} a Derivación potable:`, err?.message);
  return r ? { ok: true, accion: 'movido', lead_id: r.id } : { ok: false, error: err?.message };
}

async function llamar(linea, body) {
  const r = await fetch(URL(), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-clave': clave(linea) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (r.status >= 400) { const e = new Error(j.error || 'HTTP ' + r.status); e.http = r.status; throw e; }
  return j;
}

// Avisar a Kommo que el lead ya está trabajado. Un aviso por derivación (si se repite en 15 min, no se manda de nuevo).
export async function avisarDerivacion(sid, jid, { motivo = '', nombre = '', etiqueta = '', visita = false } = {}) {
  const linea = ['laila', 'lolo'].includes(agenteDe(sid)) ? agenteDe(sid) : 'ara';
  if (linea === 'lolo') return avisarLolo(sid, jid, { motivo, nombre, visita });
  if (linea === 'laila') return avisarLaila(sid, jid, { motivo, nombre, etiqueta });
  if (!clave(linea)) { console.warn(`📨 Kommo: falta la variable KOMMO_CLAVE_${linea.toUpperCase()} (no se avisó la derivación)`); return { ok: false, error: 'sin clave' }; }
  const telefono = telefonoDe(sid, jid);
  if (st.reciente.get(sid, jid, Date.now() - 15 * 60 * 1000)) {
    if (etiqueta && telefono) etiquetarLead(null, telefono, etiqueta).catch(() => {});
    return { ok: true, accion: 'ya_avisado' };
  }
  if (!telefono) { st.add.run(sid, jid, linea, '', motivo, 0, 'error', null, 'sin teléfono del cliente', Date.now()); console.warn('📨 Kommo: el cliente no tiene teléfono visible, no se pudo avisar'); return { ok: false, error: 'sin teléfono' }; }
  const L = q.getLead.get(sid, jid) || {};
  const body = { empresa: EMPRESA(), linea, telefono, nombre: limpio(L.nombre) || limpio(nombre) || limpio(q.getChat.get(sid, jid)?.name) || undefined, nota: armarNota(sid, jid, motivo) };
  let res = null, err = null;
  for (let intento = 1; intento <= 2; intento++) {
    try { res = await llamar(linea, body); err = null; break; }
    catch (e) { err = e; if (e.http) break; if (intento === 1) await new Promise(r => setTimeout(r, 3000)); }   // error de red: se reintenta una vez
  }
  const ok = !!res?.ok;
  st.add.run(sid, jid, linea, telefono, String(motivo).slice(0, 300), ok ? 1 : 0, res?.accion || 'error', res?.lead_id != null ? String(res.lead_id) : null, err?.message || (ok ? null : 'Kommo no aceptó el cambio'), Date.now());
  if (ok) console.log(`📨 Kommo: ${body.nombre || telefono} → columna ${linea} (${res.accion}, lead ${res.lead_id})`);
  // Laila: etiqueta VENDE o COMPRA para que Kommo lo mande a su embudo
  if (etiqueta) await etiquetarLead(res?.lead_id || null, telefono, etiqueta);
  else console.error(`📨 Kommo: no se pudo avisar ${telefono}:`, err?.message || 'Kommo no aceptó el cambio');
  return res || { ok: false, error: err?.message };
}

// Lolo: el lead va directo a CONSIGNAS > Lolo (Bot Consigna) con Fabricio de responsable, por la API de Kommo
async function avisarLolo(sid, jid, { motivo = '', nombre = '', visita = false } = {}) {
  // Si el cliente ya tiene una visita próxima, el lead se queda en "Visita confirmada" (no vuelve atrás)
  if (!visita) { const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); visita = !!db.prepare(`SELECT 1 FROM citas WHERE session_id = ? AND jid = ? AND fecha >= ? AND COALESCE(estado,'pendiente') IN ('pendiente','confirmada') LIMIT 1`).get(sid, jid, hoy); }
  // La visita agendada siempre se manda (aunque se haya derivado hace un rato): cambia el lead de columna
  if (!visita && st.reciente.get(sid, jid, Date.now() - 15 * 60 * 1000)) return { ok: true, accion: 'ya_avisado' };
  const telefono = telefonoDe(sid, jid);
  if (!telefono) { st.add.run(sid, jid, 'lolo', '', motivo, 0, 'error', null, 'sin teléfono del cliente', Date.now()); return { ok: false, error: 'sin teléfono' }; }
  let id = null, err = null;
  for (let intento = 1; intento <= 2 && !id; intento++) {
    try { id = await moverLeadLolo(telefono, armarNota(sid, jid, motivo), { visita }); err = null; }
    catch (e) { err = e; if (intento === 1) await new Promise(r => setTimeout(r, 3000)); }
  }
  st.add.run(sid, jid, 'lolo', telefono, String(motivo).slice(0, 300), id ? 1 : 0, id ? 'movido' : 'error', id ? String(id) : null, err?.message || null, Date.now());
  if (id) console.log(`📨 Kommo: ${nombre || telefono} → CONSIGNAS > ${visita ? 'Visita confirmada' : 'Lolo (Bot Consigna)'}, responsable Fabricio (lead ${id})`);
  else console.error(`📨 Kommo: no pude mover el lead de ${telefono} a Consignas:`, err?.message);
  return id ? { ok: true, accion: 'movido', lead_id: id } : { ok: false, error: err?.message };
}

// Una sola vez: las visitas de Lolo ya agendadas (de hoy en adelante) pasan a "Visita confirmada" en Kommo
export async function pasarVisitasLolo() {
  if (q.getSetting.get('kommo_visitas_lolo_v1') || !TOKEN()) return;
  q.setSetting.run('kommo_visitas_lolo_v1', '1');
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const citas = db.prepare(`SELECT DISTINCT session_id, jid, nombre, fecha, hora FROM citas WHERE fecha >= ? AND COALESCE(estado,'pendiente') IN ('pendiente','confirmada')`).all(hoy).filter(c => agenteDe(c.session_id) === 'lolo');
  let ok = 0;
  for (const c of citas) {
    const r = await avisarLolo(c.session_id, c.jid, { motivo: `Visita agendada: ${c.fecha} ${c.hora || ''}`.trim(), nombre: c.nombre, visita: true }).catch(() => null);
    if (r?.ok) ok++;
    await new Promise(res => setTimeout(res, 400));
  }
  console.log(`📨 Kommo: ${ok} de ${citas.length} visitas de Lolo pasadas a "Visita confirmada"`);
}

export function estado() { return { url: URL(), empresa: EMPRESA(), lineas: configurado(), avisos: st.ultimos.all(30) }; }
