// INFORME DIARIO (14/12/2026)
// Todos los días a las 23:00 (hora de Córdoba) le llega a Adrián, a su propio WhatsApp, un resumen del día:
// visitas agendadas para mañana, leads que entraron por cada bot, clientes potables, derivados, perdidos, etc.
// Se manda desde su mismo celular (chat "Mensaje a ti mismo"); si no está conectado, desde el del Vigilante.
import db, { q } from './db.js';
import wa from './wa.js';
import { agenteDe, NOMBRES } from './agentes.js';
import { getSettings } from './ara.js';
import { enviarA } from './vigilante.js';
import { esPrivado } from './privado.js';
import { tipoDeChat } from './embudo.js';

const TZ = 'America/Argentina/Cordoba';
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function getConfig() {
  let v = {}; try { v = JSON.parse(q.getSetting.get('informe')?.value || '{}'); } catch {}
  return { enabled: true, hora: '23:00', telefono: '5493513454412', ultimo: '', ...v };
}
export function saveConfig(b = {}) {
  const c = getConfig();
  if (b.enabled !== undefined) c.enabled = !!b.enabled;
  if (/^\d{2}:\d{2}$/.test(b.hora || '')) c.hora = b.hora;
  if (b.telefono) { let d = String(b.telefono).replace(/\D/g, ''); if (d.length === 10) d = '549' + d; if (d.length >= 12) c.telefono = d; }
  if (b.ultimo !== undefined) c.ultimo = b.ultimo;
  q.setSetting.run('informe', JSON.stringify(c));
  return c;
}

// Fecha y hora "de Córdoba" (UTC-3, sin horario de verano)
const local = (ms = Date.now()) => new Date(ms - 3 * 3600e3);
const isoLocal = (ms) => local(ms).toISOString().slice(0, 10);
const inicioDia = (ms = Date.now()) => { const d = local(ms); d.setUTCHours(0, 0, 0, 0); return Math.floor((d.getTime() + 3 * 3600e3) / 1000); };
const fechaLarga = (iso) => { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d)); return `${DIAS[dt.getUTCDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`; };
const individual = (jid) => /@(s\.whatsapp\.net|lid|ig|fb)$/.test(jid || '');

// Celulares donde trabaja cada bot
function celularesDeBots() {
  const s = getSettings();
  const out = {};
  for (const ses of q.listSessions.all()) {
    if (esPrivado(ses.id)) continue;
    const ag = agenteDe(ses.id);
    if (ag === 'ara' && s.sessions?.length && !s.sessions.includes(ses.id)) continue;   // ARA solo en sus celulares
    if (ag === 'ara' && !s.sessions?.length) continue;
    (out[ag] = out[ag] || []).push(ses);
  }
  return out;
}

export function datos(ms = Date.now()) {
  const desde = inicioDia(ms), hasta = desde + 86400;
  const manana = isoLocal(ms + 86400e3), hoy = isoLocal(ms);
  const bots = celularesDeBots();
  const sidsBot = Object.values(bots).flat().map(s => s.id);
  const enBots = (sid) => sidsBot.includes(sid);

  // Leads nuevos: chats de clientes cuyo primer mensaje fue hoy, en los celulares de cada bot
  const porBot = {};
  for (const [ag, sesiones] of Object.entries(bots)) {
    let nuevos = 0, atendidos = 0;
    for (const ses of sesiones) {
      const chats = db.prepare('SELECT jid FROM chats WHERE session_id = ? AND is_group = 0 AND last_ts >= ?').all(ses.id, desde).filter(c => individual(c.jid));
      for (const c of chats) {
        const primero = db.prepare('SELECT MIN(ts) AS t FROM messages WHERE session_id = ? AND jid = ?').get(ses.id, c.jid)?.t;
        if (primero >= desde && primero < hasta) nuevos++;
        if (db.prepare('SELECT 1 FROM messages WHERE session_id = ? AND jid = ? AND by_bot = 1 AND ts >= ? AND ts < ? LIMIT 1').get(ses.id, c.jid, desde, hasta)) atendidos++;
      }
    }
    porBot[ag] = { nuevos, atendidos, celulares: sesiones.map(s => s.name) };
  }

  // Calificados con crédito hoy (DNI que dio "califica")
  let califican = [];
  try { califican = db.prepare(`SELECT DISTINCT session_id, jid FROM creditos WHERE resultado = 'califica' AND COALESCE(updated_at, created_at) >= ? AND COALESCE(updated_at, created_at) < ?`).all(desde * 1000, hasta * 1000).filter(r => enBots(r.session_id)); } catch {}
  if (!califican.length) try { califican = db.prepare(`SELECT DISTINCT session_id, jid FROM creditos WHERE resultado = 'califica' AND COALESCE(updated_at, created_at) >= ? AND COALESCE(updated_at, created_at) < ?`).all(desde, hasta).filter(r => enBots(r.session_id)); } catch {}
  let noCalifican = 0;
  try { noCalifican = db.prepare(`SELECT COUNT(DISTINCT session_id || jid) AS n FROM creditos WHERE resultado = 'no_califica' AND (created_at BETWEEN ? AND ? OR created_at BETWEEN ? AND ?)`).get(desde, hasta, desde * 1000, hasta * 1000)?.n || 0; } catch {}

  // Derivados a un asesor hoy
  let derivados = [];
  try { derivados = db.prepare('SELECT session_id, jid FROM asignaciones WHERE asignado_at BETWEEN ? AND ? OR asignado_at BETWEEN ? AND ?').all(desde, hasta, desde * 1000, hasta * 1000).filter(r => enBots(r.session_id)); } catch {}

  // Visitas: agendadas hoy y las de mañana
  const citasHoy = db.prepare(`SELECT session_id, jid FROM citas WHERE COALESCE(estado,'pendiente') <> 'cancelada' AND (created_at BETWEEN ? AND ? OR created_at BETWEEN ? AND ?)`).all(desde, hasta, desde * 1000, hasta * 1000);
  const visitasManana = db.prepare(`SELECT c.*, s.name AS session_name FROM citas c LEFT JOIN sessions s ON s.id = c.session_id
    WHERE c.fecha = ? AND COALESCE(c.estado,'pendiente') IN ('pendiente','confirmada') ORDER BY c.hora`).all(manana).filter(v => !esPrivado(v.session_id));

  // Perdidos y ganados hoy (embudo)
  let perdidos = 0, ganados = 0;
  try {
    for (const r of db.prepare('SELECT session_id, jid FROM chat_etapa WHERE (updated_at BETWEEN ? AND ?) OR (updated_at BETWEEN ? AND ?)').all(desde, hasta, desde * 1000, hasta * 1000)) {
      if (!enBots(r.session_id)) continue;
      const t = tipoDeChat(r.session_id, r.jid); if (t === 'perdido') perdidos++; else if (t === 'ganado') ganados++;
    }
  } catch {}

  // Potables: clientes de hoy que calificaron, se derivaron a un asesor o agendaron visita (sin repetir)
  const potables = new Set([...califican, ...derivados, ...citasHoy.filter(r => enBots(r.session_id))].map(r => r.session_id + '|' + r.jid)).size;

  return { hoy, manana, porBot, califican: califican.length, noCalifican, derivados: derivados.length, citasHoy: citasHoy.length, visitasManana, perdidos, ganados, potables };
}

export function texto(d = datos()) {
  const tot = Object.values(d.porBot).reduce((a, b) => a + b.nuevos, 0);
  const bots = Object.entries(d.porBot).map(([ag, v]) => `• ${NOMBRES[ag] || ag}: *${v.nuevos}* nuevos · ${v.atendidos} atendidos`).join('\n') || '• (no hay celulares con bots)';
  const vis = d.visitasManana.length
    ? d.visitasManana.map(v => `• ${v.hora || '--:--'} — ${v.nombre || String(v.jid || '').split('@')[0]}${v.vehiculo ? ' · ' + v.vehiculo : ''}${v.motivo ? ' (' + String(v.motivo).slice(0, 60) + ')' : ''}`).join('\n')
    : '• No hay visitas agendadas.';
  return [
    `📊 *INFORME DEL DÍA — ${fechaLarga(d.hoy)}*`,
    `\n📅 *Visitas para mañana (${fechaLarga(d.manana)}): ${d.visitasManana.length}*\n${vis}`,
    `\n📥 *Leads que entraron hoy: ${tot}*\n${bots}`,
    `\n🔥 *Clientes potables hoy: ${d.potables}*\n• Calificaron crédito: ${d.califican}\n• Derivados a un asesor: ${d.derivados}\n• Visitas agendadas hoy: ${d.citasHoy}`,
    `\n📉 No calificaron: ${d.noCalifican} · Perdidos: ${d.perdidos}${d.ganados ? ` · Ganados: ${d.ganados}` : ''}`,
    `\n_ARM · Tutu Automotores_`,
  ].join('\n');
}

// Se manda desde el celular protegido cuyo número es el destino (su propio chat); si no está, desde el Vigilante
export async function enviar(c = getConfig()) {
  const msg = texto();
  const propio = q.listSessions.all().find(s => String(s.phone || '').replace(/\D/g, '').slice(-10) === c.telefono.slice(-10));
  const ses = propio && wa.list().find(x => x.id === propio.id && x.status === 'open');
  if (ses) { await wa.sendText(ses.id, c.telefono + '@s.whatsapp.net', msg, { byBot: true }); return { desde: ses.name, a: c.telefono }; }
  const r = await enviarA(c.telefono, msg);
  return { desde: r?.desde, a: c.telefono };
}

export function startInforme() {
  setInterval(async () => {
    const c = getConfig();
    if (!c.enabled) return;
    const ahora = local();
    const hhmm = ahora.toISOString().slice(11, 16), hoy = ahora.toISOString().slice(0, 10);
    if (hhmm < c.hora || c.ultimo === hoy) return;
    saveConfig({ ultimo: hoy });
    try { const r = await enviar(c); console.log(`📊 Informe diario enviado a ${r.a} desde ${r.desde}`); }
    catch (e) { console.error('📊 Informe diario: no se pudo mandar:', e.message); saveConfig({ ultimo: '' }); }
  }, 60e3);
}
