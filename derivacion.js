// DERIVACIÓN DE CONSULTAS (bandeja compartida, como Kommo)
// El cliente siempre le escribe al mismo número (ARA, Laila…). Cuando hay que pasarlo a una persona
// (porque ARA/Laila derivan o porque alguien toca "Derivar" en el chat), el repartidor elige un vendedor:
//  - Si el cliente ya tenía vendedor, se respeta (vuelve con el mismo).
//  - Si no, por turno (round-robin) entre los vendedores disponibles ahora (día y horario de cada uno).
// El chat le aparece al vendedor en su CRM y responde desde el mismo número del cliente; además el Vigilante
// le manda un WhatsApp con la ficha. Si en X minutos (15 por defecto) nadie le contesta al cliente, la consulta
// pasa al siguiente de la ronda. Si ya pasó por todos, se avisa al administrador.
import { EventEmitter } from 'events';
import db, { q } from './db.js';
import wa from './wa.js';
import { enviarA, getConfig as vigConfig } from './vigilante.js';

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

const st = {
  get: db.prepare('SELECT * FROM asignaciones WHERE session_id = ? AND jid = ?'),
  set: db.prepare(`INSERT INTO asignaciones (session_id, jid, vendedor, asignado_at, motivo, por, respondido_at, previos, agotado)
    VALUES (@session_id, @jid, @vendedor, @asignado_at, @motivo, @por, NULL, @previos, 0)
    ON CONFLICT(session_id, jid) DO UPDATE SET vendedor = excluded.vendedor, asignado_at = excluded.asignado_at, motivo = excluded.motivo,
      por = excluded.por, respondido_at = NULL, previos = excluded.previos, agotado = 0`),
  del: db.prepare('DELETE FROM asignaciones WHERE session_id = ? AND jid = ?'),
  respondida: db.prepare('UPDATE asignaciones SET respondido_at = ? WHERE session_id = ? AND jid = ? AND respondido_at IS NULL'),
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
  slaMin: 15,              // minutos para la primera respuesta antes de pasarla al siguiente
  reasignar: true,
  avisarWa: true,          // además de mostrarla en el CRM, avisarle al vendedor por WhatsApp con la ficha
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
  for (const k of ['enabled', 'slaMin', 'reasignar', 'avisarWa', 'horaDesde', 'horaHasta', 'vendedores']) if (body[k] !== undefined) c[k] = body[k];
  c.enabled = !!c.enabled; c.reasignar = !!c.reasignar; c.avisarWa = !!c.avisarWa;
  c.slaMin = Math.max(3, Math.min(240, parseInt(c.slaMin) || 15));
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
function telVendedor(v) {
  const t = v.telefono || q.getSetting.get('tareas_tel_' + v.sid)?.value || q.getSession.get(v.sid)?.phone || '';
  return String(t).replace(/\D/g, '');
}
export function responsableDe(sid, jid) { return st.get.get(sid, jid) || null; }
export function puedeVer(vendedorSid, sid, jid) { const a = st.get.get(sid, jid); return !!(a && a.vendedor && a.vendedor === vendedorSid); }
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
export function textoAviso(a, f, c, extra = '') {
  const link = `${URL_BASE()}/#chat=${encodeURIComponent(a.session_id + '|' + a.jid)}`;
  const l = [
    `🔀 *CONSULTA DERIVADA*${extra ? ' — ' + extra : ''}`,
    `👤 *${f.nombre || 'Cliente sin nombre'}*${f.tel ? ' (' + f.tel + ')' : ''}`,
    `📱 Escribió a: ${nombreSesion(a.session_id)}`,
    a.motivo ? `📝 ${String(a.motivo).slice(0, 400)}` : '',
    f.busca ? `🚗 Busca: ${f.busca.slice(0, 200)}` : '', f.permuta ? `🔁 Entrega: ${f.permuta.slice(0, 150)}` : '',
    f.pago ? `💵 Pago: ${f.pago}` : '', f.credito ? `💳 Crédito: ${String(f.credito).slice(0, 120)}` : '',
    f.ultimo ? `💬 «${String(f.ultimo).replace(/\s+/g, ' ').slice(0, 160)}»` : '',
  ];
  const pie = [`Respondele desde el CRM (entrá con tu usuario), así le sigue escribiendo al mismo número:`, link,
    c.reasignar ? `⏱️ Si en ${c.slaMin} min no le contestás, pasa al siguiente vendedor.` : ''];
  return l.filter(Boolean).join('\n') + '\n\n' + pie.filter(Boolean).join('\n');
}
async function avisar(numero, texto) {
  if (!numero) return false;
  try { await enviarA(numero, texto); return true; } catch (e) { console.error('🔀 Derivación: no pude avisar por WhatsApp:', e.message); return false; }
}
const avisarAdmin = (texto) => avisar(vigConfig().destino, texto);

// ---------------- El repartidor ----------------
// Por turno entre los disponibles ahora, salteando a los que ya la tuvieron y al propio celular del chat
export function elegir({ excluir = [], c = getConfig() } = {}) {
  const lista = c.vendedores;
  if (!lista.length) return null;
  const libres = lista.filter(v => disponibleAhora(v, c) && !excluir.includes(v.sid));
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
  if (!c.enabled && por !== 'manual') return { ok: false, apagado: true };
  if (!/@(s\.whatsapp\.net|lid)$/.test(jid)) throw new Error('Solo se pueden derivar chats con clientes (no grupos)');
  const prev = st.get.get(sid, jid);
  let v = null, extra = '';
  if (vendedor) {
    v = c.vendedores.find(x => x.sid === vendedor) || (q.getSession.get(vendedor) ? { sid: vendedor } : null);
    if (!v) throw new Error('Ese vendedor no existe');
  } else if (prev?.vendedor && c.vendedores.some(x => x.sid === prev.vendedor)) {
    v = c.vendedores.find(x => x.sid === prev.vendedor);        // el cliente ya tenía vendedor: vuelve con el mismo
    extra = 'el cliente volvió a escribir';
  } else {
    v = elegir({ excluir: [sid], c });
  }
  const a = { session_id: sid, jid, vendedor: v?.sid || null, asignado_at: now(), motivo: String(motivo || prev?.motivo || '').slice(0, 600), por, previos: JSON.stringify(v ? [v.sid] : []) };
  st.set.run(a);
  st.log.run(sid, jid, a.vendedor, prev?.vendedor || null, por + (quien ? ':' + quien : ''), a.motivo, a.asignado_at);
  if (v && !vendedor && !extra) guardarPuntero(v.sid);
  const f = ficha(sid, jid);
  if (v) {
    if (c.avisarWa) avisar(telVendedor(v), textoAviso(a, f, c, extra));
    console.log(`🔀 Derivación: ${f.nombre || jid.split('@')[0]} → ${nombreSesion(v.sid)} (${por})`);
  } else {
    console.log(`🔀 Derivación: ${f.nombre || jid.split('@')[0]} quedó sin asignar (no hay vendedores disponibles)`);
    if (c.avisarWa) avisarAdmin(`🔀 *CONSULTA SIN ASIGNAR*\nNo hay vendedores disponibles para ${f.nombre || 'un cliente'}${f.tel ? ' (' + f.tel + ')' : ''}.\n${a.motivo ? '📝 ' + a.motivo + '\n' : ''}${URL_BASE()}/#chat=${encodeURIComponent(sid + '|' + jid)}`);
  }
  emitir(a, { de: prev?.vendedor || null, por });
  return { ok: true, vendedor: v?.sid || null, vendedor_nombre: v ? nombreSesion(v.sid) : null, mismo: !!extra };
}

export function quitar(sid, jid, quien = '') {
  const prev = st.get.get(sid, jid);
  if (!prev) return { ok: true };
  st.del.run(sid, jid);
  st.log.run(sid, jid, null, prev.vendedor, 'quitar' + (quien ? ':' + quien : ''), '', now());
  eventos.emit('asignacion', { session_id: sid, jid, vendedor: null, de: prev.vendedor });
  return { ok: true };
}

// Una persona (no el bot) le escribió al cliente: la consulta quedó atendida
export function marcarRespuesta(sid, jid) {
  const a = st.get.get(sid, jid);
  if (!a || a.respondido_at) return false;
  st.respondida.run(now(), sid, jid);
  emitir(a, { respondida: true });
  return true;
}

// ---------------- SLA: si nadie contesta, pasa al siguiente ----------------
let corriendo = false;
export async function revisarSla() {
  const c = getConfig();
  if (corriendo || !c.enabled || !c.reasignar || !enHorario(c)) return;
  corriendo = true;
  try {
    const desde = aperturaHoy(c);
    for (const a of st.pendientes.all()) {
      const inicio = Math.max(a.asignado_at || 0, desde);
      if (now() - inicio < c.slaMin * 60) continue;
      if (a.asignado_at < now() - 3 * 86400) continue;                       // muy vieja: no la toco
      const previos = (() => { try { return JSON.parse(a.previos || '[]'); } catch { return []; } })();
      const v = elegir({ excluir: [a.session_id, ...previos, a.vendedor].filter(Boolean), c });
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
      st.log.run(a.session_id, a.jid, v.sid, a.vendedor, 'reasignada', `sin respuesta en ${c.slaMin} min`, nueva.asignado_at);
      guardarPuntero(v.sid);
      const f = ficha(a.session_id, a.jid);
      if (c.avisarWa) {
        await avisar(telVendedor(v), textoAviso(nueva, f, c, a.vendedor ? `${nombreSesion(a.vendedor)} no respondió` : ''));
        const viejo = c.vendedores.find(x => x.sid === a.vendedor);
        if (viejo) await avisar(telVendedor(viejo), `🔀 La consulta de *${f.nombre || f.tel || 'un cliente'}* pasó a ${nombreSesion(v.sid)} porque no tuvo respuesta en ${c.slaMin} min.`);
      }
      console.log(`🔀 Derivación: ${f.nombre || a.jid.split('@')[0]} reasignada de ${nombreSesion(a.vendedor) || 'nadie'} a ${nombreSesion(v.sid)}`);
      emitir(nueva, { de: a.vendedor, por: 'reasignada' });
    }
  } catch (e) { console.error('🔀 Derivación SLA:', e.message); }
  finally { corriendo = false; }
}

// ---------------- Para el panel ----------------
export function estado() {
  const c = getConfig();
  const carga = Object.fromEntries(st.cuenta.all().map(r => [r.vendedor, r.n]));
  return {
    ...c, enHorario: enHorario(c),
    sesiones: wa.list().map(s => ({ id: s.id, name: s.name, phone: s.phone, status: s.status })),
    vendedores: c.vendedores.map(v => ({ ...v, nombre: nombreSesion(v.sid), ahora: disponibleAhora(v, c), pendientes: carga[v.sid] || 0, telAviso: telVendedor(v) })),
  };
}
export function activas(horas = 48) {
  return st.activas.all(now() - horas * 3600).map(a => ({ ...a, vendedor_nombre: a.vendedor ? nombreSesion(a.vendedor) : null, tel: telDeChat(a.jid) }));
}
export function opciones() {
  const c = getConfig();
  return c.vendedores.map(v => ({ sid: v.sid, nombre: nombreSesion(v.sid), ahora: disponibleAhora(v, c) }));
}

export function startDerivacion() {
  const c = getConfig();
  console.log(c.enabled ? `🔀 Derivación: ${c.vendedores.length} vendedor(es) en la ronda · reasigna a los ${c.slaMin} min sin respuesta` : '🔀 Derivación: apagada');
  setInterval(() => revisarSla(), 60 * 1000);
}
