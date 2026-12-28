// TAREAS: agenda de cada usuario del panel (admin o vendedor). El Vigilante le avisa por WhatsApp
// SOLO a quien cargó la tarea, al número personal que puso: 30 min antes, a la hora, y si a la hora
// siguiente sigue sin hacer, un último aviso de "vencida".
import db, { q } from './db.js';
import { enviarA } from './vigilante.js';

db.exec(`CREATE TABLE IF NOT EXISTS tareas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL, notas TEXT, fecha TEXT NOT NULL, hora TEXT,
  session_id TEXT, jid TEXT, cliente TEXT,
  creador TEXT NOT NULL, creador_nombre TEXT, avisar_a TEXT,
  hecha INTEGER DEFAULT 0, hecha_at INTEGER,
  aviso_antes INTEGER DEFAULT 0, aviso_hora INTEGER DEFAULT 0, aviso_vencida INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_tareas_fecha ON tareas(fecha, hora);
CREATE INDEX IF NOT EXISTS idx_tareas_creador ON tareas(creador, fecha);`);

const now = () => Math.floor(Date.now() / 1000);
const HORA_SIN_HORA = '09:00';           // tareas de "todo el día": se avisan a las 9
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/, RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
// Córdoba no tiene horario de verano: siempre UTC-3
export const momento = (t) => Math.floor(Date.parse(`${t.fecha}T${t.hora || HORA_SIN_HORA}:00-03:00`) / 1000);

export const creadorDe = (user) => user.admin ? 'admin' : user.sid;
const nombreDe = (user) => user.nombre ? user.nombre : user.admin ? 'Admin' : (q.getSession.get(user.sid)?.name || 'Vendedor');

const st = {
  lista: db.prepare(`SELECT * FROM tareas WHERE (@todos = 1 OR creador = @creador) AND fecha BETWEEN @desde AND @hasta ORDER BY fecha, COALESCE(NULLIF(hora,''),'99:99'), id`),
  vencidas: db.prepare(`SELECT * FROM tareas WHERE (@todos = 1 OR creador = @creador) AND hecha = 0 AND fecha < @hoy ORDER BY fecha, hora`),
  get: db.prepare('SELECT * FROM tareas WHERE id = ?'),
  add: db.prepare(`INSERT INTO tareas (titulo, notas, fecha, hora, session_id, jid, cliente, creador, creador_nombre, avisar_a, created_at, updated_at)
    VALUES (@titulo, @notas, @fecha, @hora, @session_id, @jid, @cliente, @creador, @creador_nombre, @avisar_a, @t, @t)`),
  del: db.prepare('DELETE FROM tareas WHERE id = ?'),
  pendientesAviso: db.prepare(`SELECT * FROM tareas WHERE hecha = 0 AND COALESCE(avisar_a,'') <> '' AND aviso_vencida = 0 AND fecha BETWEEN ? AND ?`),
  marca: (campo) => db.prepare(`UPDATE tareas SET ${campo} = 1 WHERE id = ?`),
};

function limpiar(b, previo = {}) {
  const t = {
    titulo: String(b.titulo ?? previo.titulo ?? '').trim().slice(0, 200),
    notas: String(b.notas ?? previo.notas ?? '').trim().slice(0, 4000),
    fecha: String(b.fecha ?? previo.fecha ?? '').trim(),
    hora: String(b.hora ?? previo.hora ?? '').trim(),
    session_id: b.session_id !== undefined ? (b.session_id || null) : (previo.session_id ?? null),
    jid: b.jid !== undefined ? (b.jid || null) : (previo.jid ?? null),
    cliente: String(b.cliente ?? previo.cliente ?? '').trim().slice(0, 120),
    avisar_a: String(b.avisar_a ?? previo.avisar_a ?? '').replace(/[^\d,\s+]/g, '').trim().slice(0, 60),
  };
  if (!t.titulo) throw new Error('Poné qué hay que hacer');
  if (!RE_FECHA.test(t.fecha)) throw new Error('La fecha no es válida');
  if (t.hora && !RE_HORA.test(t.hora)) throw new Error('La hora no es válida');
  return t;
}

const puede = (user, t) => user.admin || t.creador === user.sid;
function propia(user, id) {
  const t = st.get.get(parseInt(id) || 0);
  if (!t || !puede(user, t)) { const e = new Error('No existe esa tarea'); e.status = 404; throw e; }
  return t;
}

export function listar(user, desde, hasta) {
  const p = { todos: user.admin ? 1 : 0, creador: creadorDe(user), desde, hasta };
  const hoy = new Date((now() - 3 * 3600) * 1000).toISOString().slice(0, 10);
  return { tareas: st.lista.all(p), vencidas: st.vencidas.all({ todos: p.todos, creador: p.creador, hoy }) };
}
export function crear(user, body) {
  const t = limpiar(body);
  const r = st.add.run({ ...t, creador: creadorDe(user), creador_nombre: nombreDe(user), t: now() });
  if (momento(t) < now() - 300) db.prepare('UPDATE tareas SET aviso_antes = 1, aviso_hora = 1, aviso_vencida = 1 WHERE id = ?').run(r.lastInsertRowid);   // ya pasó: no avisa
  if (t.avisar_a) q.setSetting.run('tareas_tel_' + creadorDe(user), t.avisar_a);   // se recuerda para la próxima
  return st.get.get(r.lastInsertRowid);
}
export function editar(user, id, body) {
  const prev = propia(user, id);
  const fields = [], vals = {};
  if (body.hecha !== undefined) { fields.push('hecha = @hecha', 'hecha_at = @hecha_at'); vals.hecha = body.hecha ? 1 : 0; vals.hecha_at = body.hecha ? now() : null; }
  const cambiaDatos = ['titulo', 'notas', 'fecha', 'hora', 'cliente', 'avisar_a', 'session_id', 'jid'].some(k => body[k] !== undefined);
  if (cambiaDatos) {
    const t = limpiar(body, prev);
    Object.assign(vals, t);
    fields.push('titulo = @titulo', 'notas = @notas', 'fecha = @fecha', 'hora = @hora', 'cliente = @cliente', 'avisar_a = @avisar_a', 'session_id = @session_id', 'jid = @jid');
    // Si cambió el momento, los avisos vuelven a empezar
    if (t.fecha !== prev.fecha || t.hora !== prev.hora) fields.push(momento(t) < now() - 300 ? 'aviso_antes = 1, aviso_hora = 1, aviso_vencida = 1' : 'aviso_antes = 0, aviso_hora = 0, aviso_vencida = 0');
    if (t.avisar_a) q.setSetting.run('tareas_tel_' + prev.creador, t.avisar_a);
  }
  if (!fields.length) return prev;
  db.prepare(`UPDATE tareas SET ${fields.join(', ')}, updated_at = @u WHERE id = @id`).run({ ...vals, u: now(), id: prev.id });
  return st.get.get(prev.id);
}
export function borrar(user, id) { st.del.run(propia(user, id).id); return { ok: true }; }
export const telPorDefecto = (user) => q.getSetting.get('tareas_tel_' + creadorDe(user))?.value || (user.admin ? '3704415138' : '');

// ---------- Avisos ----------
const hhmm = (t) => t.hora || 'todo el día';
function texto(t, tipo) {
  const cab = { antes: '⏰ *Tarea en 30 minutos*', hora: '🔔 *Es la hora de tu tarea*', vencida: '⚠️ *Tarea vencida sin marcar como hecha*' }[tipo];
  const cli = t.cliente || (t.jid ? '+' + t.jid.split('@')[0] : '');
  return `${cab}\n\n*${t.titulo}*\n🗓️ ${t.fecha.split('-').reverse().join('/')} · ${hhmm(t)}${cli ? `\n👤 ${cli}` : ''}${t.notas ? `\n📝 ${t.notas.slice(0, 300)}` : ''}` +
    (tipo === 'vencida' ? '\n\nSi ya la hiciste, marcala como hecha en el CRM.' : '');
}
let corriendo = false;
export async function revisarAvisos() {
  if (corriendo) return;
  corriendo = true;
  try {
    const t0 = now();
    const hoy = new Date((t0 - 3 * 3600) * 1000).toISOString().slice(0, 10);
    const ayer = new Date((t0 - 27 * 3600) * 1000).toISOString().slice(0, 10);
    const manana = new Date((t0 + 21 * 3600) * 1000).toISOString().slice(0, 10);
    for (const t of st.pendientesAviso.all(ayer, manana)) {
      const m = momento(t), falta = m - t0;
      let tipo = null;
      if (!t.aviso_hora && falta <= 0 && falta > -3600) tipo = 'hora';
      else if (!t.aviso_antes && !t.aviso_hora && t.hora && falta > 0 && falta <= 30 * 60) tipo = 'antes';
      else if (!t.aviso_vencida && falta <= -3600) tipo = 'vencida';
      if (!tipo) continue;
      try {
        await enviarA(t.avisar_a, texto(t, tipo));
        st.marca({ antes: 'aviso_antes', hora: 'aviso_hora', vencida: 'aviso_vencida' }[tipo]).run(t.id);
        if (tipo === 'hora') st.marca('aviso_antes').run(t.id);
        if (tipo === 'vencida') { st.marca('aviso_hora').run(t.id); st.marca('aviso_antes').run(t.id); }
        console.log(`📅 Tarea #${t.id} (${t.creador_nombre}): aviso "${tipo}" a ${t.avisar_a}`);
      } catch (e) { console.error(`📅 Tarea #${t.id}: no pude avisar —`, e.message); }
    }
  } finally { corriendo = false; }
}
export function startTareas() {
  setTimeout(() => revisarAvisos().catch(() => {}), 60 * 1000);
  setInterval(() => revisarAvisos().catch(() => {}), 60 * 1000);
}
