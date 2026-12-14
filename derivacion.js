// DERIVACIÓN DE CONSULTAS (bandeja compartida, como Kommo)
// El cliente siempre le escribe al mismo número (ARA, Laila…). Cuando hay que pasarlo a una persona
// (porque ARA/Laila derivan o porque alguien toca "Derivar" en el chat), el repartidor elige un vendedor:
//  - Si el cliente ya tenía vendedor, se respeta (vuelve con el mismo).
//  - Si no, por turno (round-robin) entre los vendedores disponibles ahora (día y horario de cada uno).
// Al vendedor le llega un WhatsApp con la ficha y un RESUMEN COMPLETO de la conversación (hecho con Gemini),
// sin link del CRM: le escribe al cliente desde su celular corporativo (link wa.me directo al cliente).
// El chat del cliente NO aparece en el panel del vendedor: solo le llega el resumen.
// Cuando el vendedor le escribe al cliente desde su celular (conectado al CRM), se detecta porque coincide el número:
// la consulta queda CONTACTADA, la tarjeta pasa a "En contacto" y ya no se pasa a otro vendedor.
// A los X minutos (15) sin escribirle se le recuerda; la consulta no se le saca hasta que pasen 24 h (configurable). Si sigue sin respuesta, pasa al siguiente de la ronda. Si ya pasó por todos, se avisa al administrador.
import { EventEmitter } from 'events';
import db, { q } from './db.js';
import wa from './wa.js';
import { linkConversacion } from './conversacion.js';
import { enviarA, getConfig as vigConfig } from './vigilante.js';
import { ponerTipo } from './embudo.js';
import { nombreAgente } from './agentes.js';

const TZ = 'America/Argentina/Cordoba';
export const eventos = new EventEmitter();

db.exec(`CREATE TABLE IF NOT EXISTS asignaciones (
  session_id TEXT NOT NULL, jid TEXT NOT NULL,
  vendedor TEXT,             -- id del celular del vendedor (su usuario del CRM); NULL = esperando que haya alguien disponible
  asignado_at INTEGER, motivo TEXT, por TEXT,
  respondido_at INTEGER,     -- primera respuesta de una persona después de asignar
  previos TEXT DEFAULT '[]', -- vendedores que ya la tuvieron en esta vuelta (para no repetir al reasignar)
  agotado INTEGER DEFAULT 0, -- ya pasó por todos y se avisó al admin
  PRIMARY KEY (session_id, jid))`);
db.exec(`CREATE TABLE IF NOT EXISTS asignaciones_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, jid TEXT, vendedor TEXT, de TEXT, por TEXT, motivo TEXT, at INTEGER)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_asig_vend ON asignaciones (vendedor)');
try { db.exec('ALTER TABLE asignaciones ADD COLUMN resumen TEXT'); } catch {}
try { db.exec('ALTER TABLE asignaciones ADD COLUMN externo INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE asignaciones ADD COLUMN recordado INTEGER DEFAULT 0'); } catch {}   // ya se le recordó al vendedor que no contestó   // 1 = ya se derivó por fuera: no se avisa más nada   // resumen de la charla (se reusa al reasignar)

const st = {
  get: db.prepare('SELECT * FROM asignaciones WHERE session_id = ? AND jid = ?'),
  set: db.prepare(`INSERT INTO asignaciones (session_id, jid, vendedor, asignado_at, motivo, por, respondido_at, previos, agotado)
    VALUES (@session_id, @jid, @vendedor, @asignado_at, @motivo, @por, NULL, @previos, 0)
    ON CONFLICT(session_id, jid) DO UPDATE SET vendedor = excluded.vendedor, asignado_at = excluded.asignado_at, motivo = excluded.motivo,
      por = excluded.por, respondido_at = NULL, previos = excluded.previos, agotado = 0, externo = 0, recordado = 0`),
  recordado: db.prepare('UPDATE asignaciones SET recordado = 1 WHERE session_id = ? AND jid = ?'),
  // "Ya derivado por fuera": queda atendida, sin vendedor y sin avisos
  externo: db.prepare(`INSERT INTO asignaciones (session_id, jid, vendedor, asignado_at, motivo, por, respondido_at, previos, agotado, externo)
    VALUES (?, ?, NULL, ?, ?, 'externo', ?, '[]', 1, 1)
    ON CONFLICT(session_id, jid) DO UPDATE SET vendedor = NULL, asignado_at = excluded.asignado_at, motivo = excluded.motivo, por = 'externo',
      respondido_at = excluded.respondido_at, previos = '[]', agotado = 1, externo = 1`),
  del: db.prepare('DELETE FROM asignaciones WHERE session_id = ? AND jid = ?'),
  respondida: db.prepare('UPDATE asignaciones SET respondido_at = ? WHERE session_id = ? AND jid = ? AND respondido_at IS NULL'),
  // El vendedor le escribió al cliente desde SU celular (conectado al CRM): misma persona, otro número
  sinContactar: db.prepare('SELECT * FROM asignaciones WHERE respondido_at IS NULL AND COALESCE(externo,0) = 0 AND asignado_at > ?'),
  contactado: db.prepare('UPDATE asignaciones SET vendedor = ?, respondido_at = ?, agotado = 0 WHERE session_id = ? AND jid = ?'),
  setResumen: db.prepare('UPDATE asignaciones SET resumen = ? WHERE session_id = ? AND jid = ?'),
  agotada: db.prepare('UPDATE asignaciones SET agotado = 1 WHERE session_id = ? AND jid = ?'),
  pendientes: db.prepare('SELECT * FROM asignaciones WHERE respondido_at IS NULL'),
  log: db.prepare('INSERT INTO asignaciones_log (session_id, jid, vendedor, de, por, motivo, at) VALUES (?,?,?,?,?,?,?)'),
  activas: db.prepare(`SELECT a.*, c.name, s.name AS session_name FROM asignaciones a
    LEFT JOIN chats c ON c.session_id = a.session_id AND c.jid = a.jid LEFT JOIN sessions s ON s.id = a.session_id
    WHERE a.asignado_at > ? ORDER BY a.asignado_at DESC LIMIT 200`),
  cuenta: db.prepare('SELECT vendedor, COUNT(*) AS n FROM asignaciones WHERE respondido_at IS NULL AND vendedor IS NOT NULL GROUP BY vendedor'),
};

// ---------------- Configuración ----------------
export const DEFAULTS = {
  enabled: true,
  slaMin: 15,              // minutos sin respuesta para recordarle al vendedor
  retenerHoras: 24,        // la consulta no se le saca al vendedor hasta que pasen estas horas desde que se le derivó
  reasignar: true,
  avisarWa: true,          // además de mostrarla en el CRM, avisarle al vendedor por WhatsApp con la ficha
  avisarAdmin: true,       // cuando ARA o Laila derivan, avisarle al administrador con la ficha del cliente
  avisarAdminTel: '3704415138',   // a quién (Abel)
  horaDesde: '09:00', horaHasta: '19:00',
  vendedores: [],          // [{ sid, disponible, telefono, dias: [1..6] }] — en orden de la ronda
  puntero: '',             // a quién le tocó la última (para que la ronda siga aunque se reinicie el servidor)
};
export function getConfig() {
  let v = {}; try { v = JSON.parse(q.getSetting.get('derivacion')?.value || '{}'); } catch {}
  return { ...JSON.parse(JSON.stringify(DEFAULTS)), ...v };
}
const hhmm = (t, def) => (/^\d{1,2}:\d{2}$/.test(String(t || '')) ? String(t).padStart(5, '0') : def);
export function saveConfig(body = {}) {
  const c = getConfig();
  for (const k of ['enabled', 'pausadoHasta', 'slaMin', 'retenerHoras', 'reasignar', 'avisarWa', 'avisarAdmin', 'avisarAdminTel', 'horaDesde', 'horaHasta', 'vendedores']) if (body[k] !== undefined) c[k] = body[k];
  c.pausadoHasta = Number(c.pausadoHasta) > Date.now() ? Number(c.pausadoHasta) : null;
  c.enabled = !!c.enabled; c.reasignar = !!c.reasignar; c.avisarWa = !!c.avisarWa; c.avisarAdmin = c.avisarAdmin !== false; c.avisarAdminTel = String(c.avisarAdminTel || '3704415138').replace(/[^\d,]/g, '') || '3704415138';
  c.slaMin = Math.max(3, Math.min(240, parseInt(c.slaMin) || 15));
  c.retenerHoras = Math.max(1, Math.min(168, parseInt(c.retenerHoras) || 24));
  c.horaDesde = hhmm(c.horaDesde, '09:00'); c.horaHasta = hhmm(c.horaHasta, '19:00');
  const vistos = new Set();
  c.vendedores = (Array.isArray(c.vendedores) ? c.vendedores : []).filter(v => v?.sid && q.getSession.get(v.sid) && !vistos.has(v.sid) && vistos.add(v.sid))
    .map(v => ({
      sid: String(v.sid), disponible: v.disponible !== false,
      telefono: String(v.telefono || '').replace(/[^\d]/g, '').slice(0, 15),
      dias: (Array.isArray(v.dias) ? v.dias : [1, 2, 3, 4, 5, 6]).map(Number).filter(d => d >= 0 && d <= 6),
      desde: v.desde ? hhmm(v.desde, '') : '', hasta: v.hasta ? hhmm(v.hasta, '') : '',
    }));
  q.setSetting.run('derivacion', JSON.stringify(c));
  eventos.emit('config', {});
  return c;
}
function guardarPuntero(sid) { const c = getConfig(); c.puntero = sid; q.setSetting.run('derivacion', JSON.stringify(c)); }
export function setDisponible(sid, disponible) {
  const c = getConfig();
  const v = c.vendedores.find(x => x.sid === sid);
  if (!v) throw new Error('Este celular no está en la lista de vendedores que reciben consultas. Pedile al administrador que lo sume.');
  v.disponible = !!disponible;
  return saveConfig(c);
}

// ---------------- Horarios ----------------
const now = () => Math.floor(Date.now() / 1000);
const toMin = (t) => { const [a, b] = String(t || '0:0').split(':').map(Number); return (a || 0) * 60 + (b || 0); };
function ahoraCba() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), min: (+p.hour % 24) * 60 + (+p.minute) };
}
const dentro = (m, a, b) => (a <= b ? m >= a && m < b : m >= a || m < b);
export function enHorario(c = getConfig()) { return dentro(ahoraCba().min, toMin(c.horaDesde), toMin(c.horaHasta)); }
// ¿El vendedor está para recibir consultas ahora? (marcado disponible, trabaja hoy y está en su horario)
export function disponibleAhora(v, c = getConfig()) {
  if (!v?.disponible) return false;
  const { dow, min } = ahoraCba();
  if (!(v.dias || []).includes(dow)) return false;
  return dentro(min, toMin(v.desde || c.horaDesde), toMin(v.hasta || c.horaHasta));
}
// Momento (epoch) en que abrió hoy la jornada: el SLA no corre fuera de horario
function aperturaHoy(c) {
  const { min } = ahoraCba();
  return now() - Math.max(0, min - toMin(c.horaDesde)) * 60;
}

// ---------------- Datos de apoyo ----------------
const nombreSesion = (sid) => q.getSession.get(sid)?.name || '';
const telDeChat = (jid) => (jid?.endsWith('@s.whatsapp.net') ? '+' + jid.split('@')[0] : '');
const redDeChat = (jid) => (/@igc?$/.test(jid || '') ? 'Instagram' : /@fbc?$/.test(jid || '') ? 'Facebook' : '');
function telVendedor(v) {
  const t = v.telefono || q.getSetting.get('tareas_tel_' + v.sid)?.value || q.getSession.get(v.sid)?.phone || '';
  return String(t).replace(/\D/g, '');
}
export function responsableDe(sid, jid) { return st.get.get(sid, jid) || null; }
export function esExterno(sid, jid) { return !!st.get.get(sid, jid)?.externo; }
// El vendedor ya no ve en su panel los chats que le derivan (le llega solo el resumen por WhatsApp)
export function puedeVer() { return false; }
const URL_BASE = () => (process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : 'https://arm-byabefer-production.up.railway.app')).replace(/\/$/, '');

export function ficha(sid, jid) {
  const chat = q.getChat.get(sid, jid) || {};
  const L = q.getLead.get(sid, jid) || {};
  let info = {}; try { info = JSON.parse(db.prepare('SELECT data FROM lead_info WHERE session_id = ? AND jid = ?').get(sid, jid)?.data || '{}'); } catch {}
  const ultimo = db.prepare(`SELECT text, type FROM messages WHERE session_id = ? AND jid = ? AND from_me = 0 ORDER BY ts DESC LIMIT 1`).get(sid, jid);
  return {
    nombre: info.nombre || L.nombre || chat.name || '', tel: telDeChat(jid),
    busca: info.auto_busca || L.vehiculo_interes || '', permuta: info.permuta_detalle || L.usado_entrega || '',
    pago: info.tipo_operacion || L.financiacion || '', credito: info.credito || L.credito || '',
    ultimo: ultimo ? (ultimo.type === 'text' ? ultimo.text : `[${ultimo.type}]`) : '',
  };
}
const waLink = (tel) => (tel ? 'https://wa.me/' + tel.replace(/\D/g, '') : '');
const SEP = '━━━━━━━━━━━━━━';
const fmtTel = (t) => { const d = String(t || '').replace(/\D/g, ''); const m = d.match(/^549(\d{3})(\d{3})(\d{4})$/); return m ? `+54 9 ${m[1]} ${m[2]}-${m[3]}` : (t || ''); };
const vieneDe = (sid) => ({ Laila: 'Tutu Match', Lolo: 'Lolo (consignas)' })[nombreAgente(sid)] || 'ARA';

// El aviso que le llega al vendedor: siempre con el mismo orden, para leerlo de un vistazo
export function textoAviso(a, f, c, extra = '', resumen = '') {
  const cab = [
    `🔀 *NUEVA CONSULTA DERIVADA*${extra ? '\n_' + extra + '_' : ''}`,
    SEP,
    `👤 *Cliente:* ${f.nombre || 'Sin nombre'}`,
    f.tel ? `📞 *Teléfono:* ${fmtTel(f.tel)}` : '',
    `📍 *Viene de:* ${vieneDe(a.session_id)}`,
    a.motivo ? `📝 *Motivo:* ${String(a.motivo).replace(/\s+/g, ' ').slice(0, 300)}` : '',
  ].filter(Boolean).join('\n');
  const cuerpo = resumen || seccionesDeFicha(f);
  const pie = [
    SEP,
    redDeChat(a.jid) ? `📲 Escribió por *${redDeChat(a.jid)}*: no tenemos su WhatsApp. Pedile al administrador que le pida el número por ahí.`
      : f.tel ? `👉 *Escribile desde este celular:*\n${waLink(f.tel)}` : '👉 WhatsApp no pasó el número de este cliente: pedíselo al administrador.',
    `🔗 *Si te queda una duda, mirá toda la conversación:*\n${linkConversacion(a.session_id, a.jid)}`,
    'Presentate como asesor de Tutu y retomá desde lo que ya habló, sin hacerle repetir nada.',
    f.tel ? '✅ Apenas le escribas, queda como *contactado* y la consulta es tuya.' : '',
    c.reasignar ? `⏱️ La consulta es tuya por ${c.retenerHoras} h. Si en ese tiempo no le escribís, pasa al siguiente vendedor.` : '',
  ].filter(Boolean).join('\n');
  return [cab, cuerpo, pie].filter(Boolean).join('\n\n');
}

// Arma las secciones (solo las que tienen datos)
function seccion(titulo, items) {
  const l = items.filter(([, v]) => v && String(v).trim() && !/^(no|sin dato|n\/a|-|—|null|desconocido|no se habló)\.?$/i.test(String(v).trim()))
    .map(([k, v]) => (k ? `• ${k}: ${String(v).trim()}` : `• ${String(v).trim()}`));
  return l.length ? `*${titulo}*\n${l.join('\n')}` : '';
}
function seccionesDeFicha(f, extra = []) {
  return [
    seccion('🎯 QUÉ BUSCA', [['Auto', f.busca]]),
    seccion('💵 PAGO Y CRÉDITO', [['Forma de pago', f.pago], ['Crédito', f.credito]]),
    seccion('🔁 PERMUTA', [['Entrega', f.permuta]]),
    extra.length ? `*💬 ÚLTIMOS MENSAJES*\n${extra.join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

// ---------------- Resumen de la conversación (Gemini) ----------------
const quienHabla = (m) => (!m.from_me ? 'Cliente' : m.by_bot ? 'Bot' : 'Tutu');
function transcripcion(sid, jid, max = 120) {
  const desde = now() - 10 * 86400;
  const msgs = db.prepare(`SELECT from_me, by_bot, ts, type, text, seconds FROM messages WHERE session_id = ? AND jid = ? AND ts >= ?
    ORDER BY ts DESC LIMIT ?`).all(sid, jid, desde, max).reverse();
  return msgs.map(m => {
    const t = String(m.text || '').replace(/\s+/g, ' ').trim();
    const tipo = m.type === 'text' ? '' : m.type === 'audio' || m.type === 'ptt' ? '[audio] ' : `[${m.type}] `;
    return t || tipo ? `${quienHabla(m)}: ${tipo}${t}`.slice(0, 700) : '';
  }).filter(Boolean);
}
async function resumirConGemini(lineas, f) {
  const ara = (await import('./ara.js')).default;
  const key = ara.geminiKey();
  if (!key) throw new Error('falta GEMINI_API_KEY');
  const model = await ara.resolveGemini('gemini-auto');
  const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
  const prompt = `Sos el asistente de una concesionaria de autos (Tutu Automotores, Córdoba). Un vendedor va a tomar este cliente y le va a escribir desde OTRO número, así que necesita saber todo lo importante sin abrir el chat.
Leé la conversación y devolvé SOLO un JSON con estos campos (texto corto en español rioplatense; si algo no se habló, dejalo en "" — no inventes):
{
 "operacion": "Compra / Venta / Consignación / Consulta",
 "auto": "qué auto/modelo/año busca o quiere vender",
 "presupuesto": "presupuesto, anticipo o cuota que puede pagar",
 "pago": "contado, financiado, permuta…",
 "dni": "DNI que pasó",
 "garante": "si tiene garante o no",
 "credito": "si se calificó y el resultado",
 "permuta": "auto que entrega: marca, modelo, año, km, estado",
 "visita": "si agendó visita: día y horario",
 "resumen": "2 a 4 frases con lo que pasó en la charla, dudas u objeciones y qué se le respondió",
 "pendiente": ["lo que quedó pendiente o se le prometió", "..."],
 "como_retomar": "tono del cliente y la mejor forma de retomarlo, en una frase"
}
"Bot" es la asistente virtual; "Tutu" es alguien del equipo.
Datos ya cargados: nombre=${f.nombre || '-'}; busca=${f.busca || '-'}; pago=${f.pago || '-'}; credito=${f.credito || '-'}; permuta=${f.permuta || '-'}.

CONVERSACIÓN:
${lineas.join('\n')}`;
  const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    // 8192: los modelos que "piensan" gastan parte del límite antes de escribir (con 2048 a veces no llegaban a responder)
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 8192, temperature: 0.2, responseMimeType: 'application/json' } }),
    signal: AbortSignal.timeout(60000),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gemini (${res.status}): ${d?.error?.message || 'error'}`);
  const txt = (d.candidates?.[0]?.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
  if (!txt) throw new Error('Gemini no devolvió el resumen (' + (d.candidates?.[0]?.finishReason || 'sin texto') + ')');
  let j; try { j = JSON.parse(txt.replace(/^```(json)?|```$/g, '')); } catch { throw new Error('Gemini devolvió un resumen que no es JSON'); }
  const v = (k) => String(j[k] ?? '').replace(/\*\*/g, '').trim();
  const pend = (Array.isArray(j.pendiente) ? j.pendiente : [j.pendiente]).map(x => String(x || '').trim()).filter(Boolean);
  return [
    seccion('🎯 QUÉ BUSCA', [['Operación', v('operacion')], ['Auto', v('auto') || f.busca], ['Presupuesto', v('presupuesto')]]),
    seccion('💵 PAGO Y CRÉDITO', [['Forma de pago', v('pago') || f.pago], ['DNI', v('dni')], ['Garante', v('garante')], ['Crédito', v('credito') || f.credito]]),
    seccion('🔁 PERMUTA', [['Entrega', v('permuta') || f.permuta]]),
    seccion('📅 VISITA', [['', v('visita')]]),
    v('resumen') ? `*💬 QUÉ PASÓ EN LA CHARLA*\n${v('resumen')}` : '',
    seccion('⚠️ PENDIENTE', pend.slice(0, 5).map(x => ['', x])),
    v('como_retomar') ? `*🧭 CÓMO RETOMARLO*\n${v('como_retomar')}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 3000);
}
// Resumen de la charla: lo hace una vez por derivación y lo guarda (al reasignar se manda el mismo).
// Si Gemini falla, manda los datos cargados y los últimos mensajes, cada uno en su renglón.
export async function resumenConversacion(sid, jid, { forzar = false } = {}) {
  const a = st.get.get(sid, jid);
  if (a?.resumen && !forzar) return a.resumen;
  const lineas = transcripcion(sid, jid);
  if (!lineas.length) return '';
  const f = ficha(sid, jid);
  let r;
  try { r = await resumirConGemini(lineas, f); }
  catch (e) {
    console.error('🔀 Derivación: no pude resumir con Gemini, reintento:', e.message);
    try { await new Promise(res => setTimeout(res, 4000)); r = await resumirConGemini(lineas, f); }
    catch (e2) {
      // Sin resumen de la IA: solo los datos cargados (nunca los últimos mensajes); la charla completa está en el link
      console.error('🔀 Derivación: tampoco salió el resumen:', e2.message);
      r = seccionesDeFicha(f) || '*💬 Sin resumen automático:* abrí el link de la conversación para ver todo.';
    }
  }
  if (a) st.setResumen.run(r, sid, jid);
  return r;
}
async function avisarConResumen(numero, a, c, extra) {
  if (!numero) return false;
  const resumen = await resumenConversacion(a.session_id, a.jid).catch(() => '');
  return avisar(numero, textoAviso(a, ficha(a.session_id, a.jid), c, extra, resumen));
}
async function avisar(numero, texto) {
  if (!numero) return false;
  try { await enviarA(numero, texto); return true; } catch (e) { console.error('🔀 Derivación: no pude avisar por WhatsApp:', e.message); return false; }
}
const avisarAdmin = (texto) => avisar(vigConfig().destino, texto);

// ARA o Laila dejaron un cliente listo para un asesor (o el cliente lo pidió): aviso al administrador con la ficha.
// Anda aunque la derivación esté en pausa. Un aviso por chat cada 2 horas como mucho.
const yaAvisadoAdmin = new Map();
// ---------------- Derivar visitas agendadas ----------------
// El admin elige visitas agendadas por ARA, Laila o Lolo y un celular: a ese número le llega, por cada visita,
// un WhatsApp con el día, la hora y el resumen de la charla.
try { db.exec('ALTER TABLE citas ADD COLUMN derivada_a TEXT'); } catch {}
try { db.exec('ALTER TABLE citas ADD COLUMN derivada_at INTEGER'); } catch {}
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const fechaLarga = (iso) => { const [y, m, d] = String(iso || '').split('-').map(Number); if (!y) return iso || ''; const dt = new Date(Date.UTC(y, m - 1, d)); return `${DIAS[dt.getUTCDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`; };
export function visitasPendientes(sid) {
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  return db.prepare(`SELECT c.*, s.name AS session_name FROM citas c LEFT JOIN sessions s ON s.id = c.session_id
    WHERE c.session_id = ? AND c.fecha >= ? AND COALESCE(c.estado,'pendiente') NOT IN ('cancelada','asistio','no_vino') ORDER BY c.fecha, c.hora`).all(sid, hoy)
    .map(c => ({ ...c, derivada_nombre: c.derivada_a ? nombreSesion(c.derivada_a) : '' }));
}
export function textoVisita(c, f, resumen) {
  const tel = f.tel || String(c.telefono || '').replace(/\D/g, '');
  return [
    [`📅 *VISITA AGENDADA DERIVADA*`, SEP,
      `👤 *Cliente:* ${c.nombre || f.nombre || 'Sin nombre'}`,
      tel ? `📞 *Teléfono:* ${fmtTel(tel)}` : '',
      `📍 *Viene de:* ${vieneDe(c.session_id)}`,
      `🗓️ *Día:* ${fechaLarga(c.fecha)}`,
      `🕙 *Hora:* ${c.hora || 'a confirmar'}`,
      c.motivo ? `📝 *Motivo:* ${String(c.motivo).replace(/\s+/g, ' ').slice(0, 300)}` : '',
      c.vehiculo ? `🚗 *Vehículo:* ${c.vehiculo}` : '',
      c.notas ? `🗒️ *Notas:* ${String(c.notas).replace(/\s+/g, ' ').slice(0, 300)}` : ''].filter(Boolean).join('\n'),
    resumen || seccionesDeFicha(f),
    [SEP,
      tel ? `👉 *Escribile desde este celular:*\n${waLink(tel)}` : '',
      `🔗 *Toda la conversación:*\n${linkConversacion(c.session_id, c.jid)}`,
      'Presentate como asesor de Tutu, confirmale la visita el día antes y recibilo en el Polo 52.'].filter(Boolean).join('\n'),
  ].filter(Boolean).join('\n\n');
}
export async function derivarVisitas(ids, destinoSid, quien = '') {
  const numero = telVendedor({ sid: destinoSid });
  if (!numero) throw new Error('Ese celular no tiene número cargado');
  const out = [];
  for (const id of ids) {
    const c = db.prepare('SELECT * FROM citas WHERE id = ?').get(id);
    if (!c) continue;
    const f = ficha(c.session_id, c.jid);
    const resumen = await resumenConversacion(c.session_id, c.jid).catch(() => '');
    const ok = await avisar(numero, textoVisita(c, f, resumen));
    if (ok) db.prepare('UPDATE citas SET derivada_a = ?, derivada_at = ? WHERE id = ?').run(destinoSid, Date.now(), id);
    out.push({ id, ok });
    console.log(`📅 Visita ${id} (${c.nombre || c.jid}) ${ok ? 'derivada' : 'NO se pudo derivar'} a ${nombreSesion(destinoSid)}${quien ? ' por ' + quien : ''}`);
  }
  return { enviadas: out.filter(x => x.ok).length, fallidas: out.filter(x => !x.ok).length, a: nombreSesion(destinoSid) };
}

export async function avisarConsultaAdmin(sid, jid, { motivo = '', agente = 'ara' } = {}) {
  const c = getConfig();
  if (!c.avisarAdmin) return false;
  const k = sid + '|' + jid;
  if (Date.now() - (yaAvisadoAdmin.get(k) || 0) < 2 * 3600 * 1000) return false;
  yaAvisadoAdmin.set(k, Date.now());
  const f = ficha(sid, jid), red = redDeChat(jid);
  const l = [
    `🙋 *CLIENTE PARA UN ASESOR* — ${({ laila: 'Laila', lolo: 'Lolo' })[agente] || 'ARA'}`,
    `👤 *${f.nombre || 'Cliente sin nombre'}*${f.tel ? ' (' + f.tel + ')' : red ? ' (' + red + ')' : ''}`,
    `📱 Escribió a: ${nombreSesion(sid)}`,
    motivo ? `📝 ${String(motivo).slice(0, 400)}` : '',
    f.busca ? `🚗 Busca: ${f.busca.slice(0, 200)}` : '', f.permuta ? `🔁 Entrega: ${f.permuta.slice(0, 150)}` : '',
    f.pago ? `💵 Pago: ${f.pago}` : '', f.credito ? `💳 Crédito: ${String(f.credito).slice(0, 120)}` : '',
    f.ultimo ? `💬 «${String(f.ultimo).replace(/\s+/g, ' ').slice(0, 160)}»` : '',
  ].filter(Boolean);
  const pie = [f.tel ? `👉 Escribile: ${waLink(f.tel)}` : '', `🖥️ Ver el chat: ${URL_BASE()}/#chat=${encodeURIComponent(sid + '|' + jid)}`].filter(Boolean);
  const ok = await avisar(c.avisarAdminTel || '3704415138', l.join('\n') + '\n\n' + pie.join('\n'));
  if (ok) console.log(`🙋 Aviso al admin: ${f.nombre || jid.split('@')[0]} quiere un asesor (${nombreSesion(sid)})`);
  return ok;
}

// ---------------- El repartidor ----------------
// Por turno entre los disponibles ahora, salteando a los que ya la tuvieron y al propio celular del chat
const ult10 = (t) => String(t || '').replace(/\D/g, '').slice(-10);
// ¿El "cliente" es el propio vendedor? (por ejemplo, un vendedor probando el bot desde su celular)
const esElCliente = (v, jid) => { const t = ult10(jid?.split('@')[0]); return t.length >= 8 && (ult10(telVendedor(v)) === t || ult10(q.getSession.get(v.sid)?.phone) === t); };
export function elegir({ excluir = [], c = getConfig(), jid = '' } = {}) {
  const lista = c.vendedores;
  if (!lista.length) return null;
  const libres = lista.filter(v => disponibleAhora(v, c) && !excluir.includes(v.sid) && !esElCliente(v, jid));
  if (!libres.length) return null;
  const i = lista.findIndex(v => v.sid === c.puntero);
  for (let k = 1; k <= lista.length; k++) {
    const v = lista[(i + k + lista.length) % lista.length];
    if (libres.includes(v)) return v;
  }
  return libres[0];
}

function emitir(a, extra = {}) {
  const r = st.get.get(a.session_id, a.jid) || { session_id: a.session_id, jid: a.jid, vendedor: null };
  eventos.emit('asignacion', { ...r, vendedor_nombre: r.vendedor ? nombreSesion(r.vendedor) : null, de: extra.de || null, ...extra });
}

// Derivar una consulta. vendedor = sid elegido a mano, o null para que decida el repartidor.
export async function derivar(sid, jid, { motivo = '', por = 'manual', vendedor = null, quien = '' } = {}) {
  const c = getConfig();
  if ((!c.enabled || pausada(c)) && por !== 'manual') return { ok: false, apagado: true };
  if (!/@(s\.whatsapp\.net|lid|ig|fb|igc|fbc)$/.test(jid)) throw new Error('Solo se pueden derivar chats con clientes (no grupos)');
  const prev = st.get.get(sid, jid);
  if (prev?.externo && por !== 'manual') {   // ya lo derivaste por fuera: ARA/Laila no lo vuelven a repartir ni se avisa
    console.log(`🔀 Derivación: ${jid.split('@')[0]} ya está derivado por fuera, no aviso nada`);
    return { ok: false, externo: true };
  }
  let v = null, extra = '';
  if (vendedor) {
    v = c.vendedores.find(x => x.sid === vendedor) || (q.getSession.get(vendedor) ? { sid: vendedor } : null);
    if (!v) throw new Error('Ese vendedor no existe');
  } else if (prev?.vendedor && c.vendedores.some(x => x.sid === prev.vendedor)) {
    v = c.vendedores.find(x => x.sid === prev.vendedor);        // el cliente ya tenía vendedor: vuelve con el mismo
    extra = 'el cliente volvió a escribir';
  } else {
    v = elegir({ excluir: [sid], c, jid });
  }
  const a = { session_id: sid, jid, vendedor: v?.sid || null, asignado_at: now(), motivo: String(motivo || prev?.motivo || '').slice(0, 600), por, previos: JSON.stringify(v ? [v.sid] : []) };
  st.set.run(a);
  st.log.run(sid, jid, a.vendedor, prev?.vendedor || null, por + (quien ? ':' + quien : ''), a.motivo, a.asignado_at);
  if (v && !vendedor && !extra) guardarPuntero(v.sid);
  const f = ficha(sid, jid);
  if (v) {
    if (c.avisarWa) resumenConversacion(sid, jid, { forzar: true }).catch(() => '')       // resumen nuevo en cada derivación
      .then(() => avisarConResumen(telVendedor(v), a, c, extra));
    console.log(`🔀 Derivación: ${f.nombre || jid.split('@')[0]} → ${nombreSesion(v.sid)} (${por})`);
  } else {
    console.log(`🔀 Derivación: ${f.nombre || jid.split('@')[0]} quedó sin asignar (no hay vendedores disponibles)`);
    if (c.avisarWa) avisarAdmin(`🔀 *CONSULTA SIN ASIGNAR*\nNo hay vendedores disponibles para ${f.nombre || 'un cliente'}${f.tel ? ' (' + f.tel + ')' : ''}.\n${a.motivo ? '📝 ' + a.motivo + '\n' : ''}${URL_BASE()}/#chat=${encodeURIComponent(sid + '|' + jid)}`);
  }
  emitir(a, { de: prev?.vendedor || null, por });
  return { ok: true, vendedor: v?.sid || null, vendedor_nombre: v ? nombreSesion(v.sid) : null, mismo: !!extra };
}

export function marcarExterno(sid, jid, quien = '') {
  if (!/@(s\.whatsapp\.net|lid|ig|fb|igc|fbc)$/.test(jid)) throw new Error('Solo se pueden marcar chats con clientes (no grupos)');
  const prev = st.get.get(sid, jid), t = now();
  st.externo.run(sid, jid, t, 'Derivado por fuera' + (quien ? ' (' + quien + ')' : ''), t);
  st.log.run(sid, jid, null, prev?.vendedor || null, 'externo' + (quien ? ':' + quien : ''), 'Derivado por fuera', t);
  eventos.emit('asignacion', { ...st.get.get(sid, jid), vendedor_nombre: null, de: prev?.vendedor || null, por: 'externo' });
  console.log(`🔀 Derivación: ${jid.split('@')[0]} marcado como derivado por fuera`);
  return { ok: true };
}

export function quitar(sid, jid, quien = '') {
  const prev = st.get.get(sid, jid);
  if (!prev) return { ok: true };
  st.del.run(sid, jid);
  st.log.run(sid, jid, null, prev.vendedor, 'quitar' + (quien ? ':' + quien : ''), '', now());
  eventos.emit('asignacion', { session_id: sid, jid, vendedor: null, de: prev.vendedor });
  return { ok: true };
}

// Una persona (no el bot) le escribió a un cliente.
//  - En el mismo chat (desde el panel o el celular de ARA/Laila): la consulta quedó atendida.
//  - Desde el celular de un vendedor a un número que coincide con una consulta derivada: queda CONTACTADA por ese
//    vendedor (aunque se la hubieran pasado a otro), la tarjeta pasa a "En contacto" y ya no se reasigna.
export function marcarRespuesta(sid, jid) {
  let ok = false;
  const t = now();
  const a = st.get.get(sid, jid);
  if (a && !a.respondido_at) { st.respondida.run(t, sid, jid); emitir(a, { respondida: true }); ok = true; }
  const tel = ult10(String(jid || '').split('@')[0]);
  if (!/@s\.whatsapp\.net$/.test(jid || '') || tel.length < 8) return ok;
  const c = getConfig();
  const esVendedor = c.vendedores.some(v => v.sid === sid);
  for (const b of st.sinContactar.all(t - 7 * 86400)) {
    if (b.session_id === sid || ult10(b.jid.split('@')[0]) !== tel) continue;
    if (b.vendedor !== sid && !esVendedor) continue;
    st.contactado.run(sid, t, b.session_id, b.jid);
    if (b.vendedor !== sid) st.log.run(b.session_id, b.jid, sid, b.vendedor, 'contactado', 'le escribió desde su celular', t);
    emitir(b, { respondida: true, contactado: true, de: b.vendedor !== sid ? b.vendedor : null });
    try { ponerTipo(b.session_id, b.jid, 'contacto', `${nombreSesion(sid)} le escribió`); } catch {}
    console.log(`🔀 Derivación: ${nombreSesion(sid)} le escribió a ${tel} desde su celular → contactado`);
    ok = true;
  }
  return ok;
}

// ---------------- SLA ----------------
// A los X min sin respuesta se le recuerda al vendedor (una vez). La consulta NO se le saca hasta que pasen
// retenerHoras (24 h por defecto) desde que se le derivó; recién ahí, si sigue sin respuesta, pasa al siguiente.
let corriendo = false;
export async function revisarSla() {
  const c = getConfig();
  if (corriendo || !c.enabled || pausada(c) || !c.reasignar || !enHorario(c)) return;
  corriendo = true;
  try {
    const desde = aperturaHoy(c);
    for (const a of st.pendientes.all()) {
      const inicio = Math.max(a.asignado_at || 0, desde);
      if (now() - inicio < c.slaMin * 60) continue;
      if (a.asignado_at < now() - (c.retenerHoras * 3600 + 3 * 86400)) continue;   // muy vieja: no la toco
      if (a.vendedor && now() - (a.asignado_at || 0) < c.retenerHoras * 3600) {
        // Todavía es del vendedor: solo se le recuerda una vez
        if (!a.recordado) {
          st.recordado.run(a.session_id, a.jid);
          const v0 = c.vendedores.find(x => x.sid === a.vendedor), f = ficha(a.session_id, a.jid);
          const quedan = Math.max(1, Math.round((a.asignado_at + c.retenerHoras * 3600 - now()) / 3600));
          if (c.avisarWa && v0) await avisar(telVendedor(v0), `⏰ *Recordatorio:* todavía no le escribiste a *${f.nombre || f.tel || 'un cliente'}*${f.tel ? ' (' + f.tel + ')' : ''}. La consulta sigue siendo tuya ${quedan} h más; después pasa al siguiente vendedor.${f.tel ? '\n' + waLink(f.tel) : ''}`);
          console.log(`🔀 Derivación: recordatorio a ${nombreSesion(a.vendedor)} por ${f.nombre || a.jid.split('@')[0]}`);
        }
        continue;
      }
      const previos = (() => { try { return JSON.parse(a.previos || '[]'); } catch { return []; } })();
      const v = elegir({ excluir: [a.session_id, ...previos, a.vendedor].filter(Boolean), c, jid: a.jid });
      if (!v) {
        if (!a.vendedor) continue;                                          // sigue esperando que alguien esté disponible
        if (!a.agotado) {
          st.agotada.run(a.session_id, a.jid);
          const f = ficha(a.session_id, a.jid);
          if (c.avisarWa) avisarAdmin(`⚠️ *CONSULTA SIN RESPUESTA*\n${f.nombre || 'Un cliente'}${f.tel ? ' (' + f.tel + ')' : ''} ya pasó por ${previos.length} vendedor(es) y nadie le contestó. Ahora la tiene ${nombreSesion(a.vendedor)}.\n${URL_BASE()}/#chat=${encodeURIComponent(a.session_id + '|' + a.jid)}`);
          emitir(a, { agotada: true });
        }
        continue;
      }
      const nueva = { session_id: a.session_id, jid: a.jid, vendedor: v.sid, asignado_at: now(), motivo: a.motivo, por: 'reasignada', previos: JSON.stringify([...new Set([...previos, v.sid])]) };
      st.set.run(nueva);
      st.log.run(a.session_id, a.jid, v.sid, a.vendedor, 'reasignada', `sin respuesta en ${c.retenerHoras} h`, nueva.asignado_at);
      guardarPuntero(v.sid);
      const f = ficha(a.session_id, a.jid);
      if (c.avisarWa) {
        await avisarConResumen(telVendedor(v), nueva, c, a.vendedor ? `${nombreSesion(a.vendedor)} no respondió` : '');
        const viejo = c.vendedores.find(x => x.sid === a.vendedor);
        if (viejo) await avisar(telVendedor(viejo), `🔀 La consulta de *${f.nombre || f.tel || 'un cliente'}* pasó a ${nombreSesion(v.sid)} porque no tuvo respuesta en ${c.retenerHoras} h.`);
      }
      console.log(`🔀 Derivación: ${f.nombre || a.jid.split('@')[0]} reasignada de ${nombreSesion(a.vendedor) || 'nadie'} a ${nombreSesion(v.sid)}`);
      emitir(nueva, { de: a.vendedor, por: 'reasignada' });
    }
  } catch (e) { console.error('🔀 Derivación SLA:', e.message); }
  finally { corriendo = false; }
}

// ---------------- Para el panel ----------------
// Pausa: mientras dure, ARA y Laila no reparten consultas, no hay recordatorios ni reasignaciones (el ARM queda solo para mirar).
// Derivar a mano desde el chat sigue funcionando. Al vencer la fecha vuelve sola.
export const pausada = (c = getConfig()) => !!(c.pausadoHasta && Date.now() < c.pausadoHasta);

export function estado() {
  const c = getConfig();
  const carga = Object.fromEntries(st.cuenta.all().map(r => [r.vendedor, r.n]));
  return {
    ...c, enHorario: enHorario(c), pausada: pausada(c),
    sesiones: wa.list().map(s => ({ id: s.id, name: s.name, phone: s.phone, status: s.status })),
    vendedores: c.vendedores.map(v => ({ ...v, nombre: nombreSesion(v.sid), ahora: disponibleAhora(v, c), pendientes: carga[v.sid] || 0, telAviso: telVendedor(v) })),
  };
}
export function activas(horas = 48) {
  return st.activas.all(now() - horas * 3600).map(a => ({ ...a, vendedor_nombre: a.vendedor ? nombreSesion(a.vendedor) : null, tel: telDeChat(a.jid) || redDeChat(a.jid) }));
}
export function opciones() {
  const c = getConfig();
  return c.vendedores.map(v => ({ sid: v.sid, nombre: nombreSesion(v.sid), ahora: disponibleAhora(v, c) }));
}

export function startDerivacion() {
  // Pedido del 9/12/2026: dejar de derivar automático por un mes (el ARM queda solo de control). Se aplica una sola vez.
  if (!q.getSetting.get('derivacion_pausa_dic2026')) {
    const cc = getConfig(); cc.pausadoHasta = Date.now() + 30 * 86400 * 1000;
    q.setSetting.run('derivacion', JSON.stringify(cc)); q.setSetting.run('derivacion_pausa_dic2026', '1');
  }
  const c = getConfig();
  if (pausada(c)) console.log(`🔀 Derivación: en pausa hasta el ${new Date(c.pausadoHasta).toLocaleDateString('es-AR', { timeZone: TZ })} (solo se deriva a mano)`);
  console.log(c.enabled ? `🔀 Derivación: ${c.vendedores.length} vendedor(es) en la ronda · recuerda a los ${c.slaMin} min y reasigna recién a las ${c.retenerHoras} h sin respuesta` : '🔀 Derivación: apagada');
  setInterval(() => revisarSla(), 60 * 1000);
}
