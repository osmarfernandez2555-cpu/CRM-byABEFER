// Base de datos SQLite (un solo archivo en DATA_DIR). Guarda celulares, chats y mensajes.
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('./data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'media'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'auth'), { recursive: true });

// Espacio libre del disco (volumen de Railway): si se llena, SQLite tira "disk I/O error"
export function espacioDisco() {
  try { const st = fs.statfsSync(DATA_DIR); return { libreMB: Math.round(st.bavail * st.bsize / 1048576), totalMB: Math.round(st.blocks * st.bsize / 1048576) }; }
  catch { return null; }
}
const esp = espacioDisco();
if (esp) console.log(`💾 Disco de datos: ${esp.libreMB} MB libres de ${esp.totalMB} MB`);
if (esp && esp.libreMB < 200) console.log('⚠️ El disco de datos está casi lleno: agrandá el volumen en Railway o borrá archivos viejos de media.');
// Si está casi lleno, mostrar qué ocupa más (solo lectura, no borra nada)
if (esp && esp.libreMB < 500) {
  const pesoDe = (p) => { try { const st = fs.statSync(p); if (!st.isDirectory()) return st.size; let t = 0; for (const f of fs.readdirSync(p)) t += pesoDe(path.join(p, f)); return t; } catch { return 0; } };
  try {
    const items = fs.readdirSync(DATA_DIR).map(f => [f, pesoDe(path.join(DATA_DIR, f))]).sort((a, b) => b[1] - a[1]).slice(0, 8);
    console.log('📦 Lo que más ocupa: ' + items.map(([f, b]) => `${f} ${Math.round(b / 1048576)} MB`).join(' · '));
  } catch {}
}

// Abrir la base con reintentos: en un redeploy el contenedor viejo puede tardar unos segundos en soltar el volumen
const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function abrirBase() {
  const archivo = path.join(DATA_DIR, 'crm.db');
  let ultimo;
  for (let i = 1; i <= 6; i++) {
    let d;
    try {
      d = new Database(archivo);
      d.pragma('journal_mode = WAL');
      return d;
    } catch (e) {
      ultimo = e;
      try { d?.close(); } catch {}
      console.log(`⚠️ No pude abrir la base (intento ${i}/6): ${e.message}`);
      if (i === 5) {
        // Último recurso: modo sin WAL (más lento pero no necesita el archivo -shm)
        try { d = new Database(archivo); d.pragma('journal_mode = DELETE'); console.log('↩️ Base abierta en modo DELETE (sin WAL)'); return d; }
        catch (e2) { ultimo = e2; try { d?.close(); } catch {} }
      }
      dormir(4000);
    }
  }
  const e2 = espacioDisco();
  console.log(`💥 No se pudo abrir la base. Disco: ${e2 ? e2.libreMB + ' MB libres de ' + e2.totalMB + ' MB' : 'sin dato'}`);
  throw ultimo;
}
const db = abrirBase();

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
  session_id TEXT NOT NULL,
  jid TEXT NOT NULL,
  name TEXT,
  PRIMARY KEY (session_id, jid)
);
CREATE TABLE IF NOT EXISTS chats (
  session_id TEXT NOT NULL,
  jid TEXT NOT NULL,
  name TEXT,
  is_group INTEGER DEFAULT 0,
  last_ts INTEGER DEFAULT 0,
  last_preview TEXT,
  last_from_me INTEGER DEFAULT 0,
  unread INTEGER DEFAULT 0,
  PRIMARY KEY (session_id, jid)
);
CREATE TABLE IF NOT EXISTS messages (
  session_id TEXT NOT NULL,
  id TEXT NOT NULL,
  jid TEXT NOT NULL,
  from_me INTEGER DEFAULT 0,
  sender_name TEXT,
  ts INTEGER NOT NULL,
  type TEXT,
  text TEXT,
  media_file TEXT,
  media_mime TEXT,
  file_name TEXT,
  seconds INTEGER,
  ptt INTEGER DEFAULT 0,
  status INTEGER DEFAULT 0,
  raw TEXT,
  PRIMARY KEY (session_id, id)
);
CREATE INDEX IF NOT EXISTS idx_msg_chat ON messages(session_id, jid, ts);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS chat_bot (
  session_id TEXT NOT NULL,
  jid TEXT NOT NULL,
  paused_until INTEGER DEFAULT 0,
  needs_human INTEGER DEFAULT 0,
  reason TEXT,
  PRIMARY KEY (session_id, jid)
);
CREATE TABLE IF NOT EXISTS citas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT, jid TEXT, nombre TEXT, telefono TEXT,
  fecha TEXT, hora TEXT, motivo TEXT, vehiculo TEXT, notas TEXT,
  estado TEXT DEFAULT 'pendiente',
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS leads (
  session_id TEXT NOT NULL, jid TEXT NOT NULL,
  nombre TEXT, interes TEXT, vehiculo_interes TEXT, presupuesto TEXT,
  usado_entrega TEXT, financiacion TEXT, notas TEXT, updated_at INTEGER,
  PRIMARY KEY (session_id, jid)
);
CREATE INDEX IF NOT EXISTS idx_chat_ts ON chats(session_id, last_ts);
`);

// Estado de cada foto de cliente enviada a Tutu Market
db.exec(`CREATE TABLE IF NOT EXISTS fotos_market (
  session_id TEXT NOT NULL, msg_id TEXT NOT NULL, jid TEXT, estado TEXT, detalle TEXT, at INTEGER,
  PRIMARY KEY (session_id, msg_id))`);

// Seguimientos automáticos (ej: oferta de consignación sin respuesta)
db.exec(`CREATE TABLE IF NOT EXISTS seguimientos (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, tipo TEXT NOT NULL, at INTEGER, estado TEXT DEFAULT 'pendiente', nombre TEXT,
  PRIMARY KEY (session_id, jid, tipo))`);

// Reinicio de conversación (números de prueba): ARA ignora lo anterior a esta fecha
db.exec(`CREATE TABLE IF NOT EXISTS reinicios (session_id TEXT NOT NULL, jid TEXT NOT NULL, at INTEGER, PRIMARY KEY (session_id, jid))`);

// Autos que el cliente cargó en el chat (cada uno es un auto distinto en Ruthina / Tutu Market).
// El último usado es el "auto actual": a ese van las fotos que manda el cliente.
db.exec(`CREATE TABLE IF NOT EXISTS autos_chat (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, stock_id INTEGER NOT NULL, auto TEXT, at INTEGER,
  PRIMARY KEY (session_id, jid, stock_id))`);

// Ficha "Info lead" de cada chat (la completa el vendedor, con ayuda de la IA)
db.exec(`CREATE TABLE IF NOT EXISTS lead_info (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, data TEXT, updated_at INTEGER, updated_by TEXT,
  PRIMARY KEY (session_id, jid))`);

// Embudo: en qué columna (etapa) está cada conversación
db.exec(`CREATE TABLE IF NOT EXISTS chat_etapa (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, etapa TEXT NOT NULL, updated_at INTEGER, updated_by TEXT,
  PRIMARY KEY (session_id, jid))`);

// Origen de cada lead (campaña, web, Tutu Market…): ver origenes.js
db.exec(`CREATE TABLE IF NOT EXISTS chat_origen (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, origen TEXT NOT NULL, detalle TEXT, auto INTEGER DEFAULT 0,
  updated_at INTEGER, updated_by TEXT, PRIMARY KEY (session_id, jid))`);

// Derivación de consultas: qué vendedor atiende cada chat (ver derivacion.js)
db.exec(`CREATE TABLE IF NOT EXISTS asignaciones (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, vendedor TEXT, asignado_at INTEGER, motivo TEXT, por TEXT,
  respondido_at INTEGER, previos TEXT DEFAULT '[]', agotado INTEGER DEFAULT 0, PRIMARY KEY (session_id, jid))`);

// Migraciones simples para bases creadas con la versión anterior
try { db.exec('ALTER TABLE messages ADD COLUMN by_bot INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE messages ADD COLUMN enviado_por TEXT'); } catch {}   // quién lo mandó desde el panel (usuarios.js)
try { db.exec('ALTER TABLE leads ADD COLUMN visita TEXT'); } catch {}   // visita acordada sin hora exacta (día y mañana/tarde)
try { db.exec('ALTER TABLE chat_bot ADD COLUMN recordado INTEGER DEFAULT 0'); } catch {} // ya le recordó al cliente que lo derivó
try { db.exec('ALTER TABLE asignaciones ADD COLUMN externo INTEGER DEFAULT 0'); } catch {}   // ya derivado por fuera (sin avisos)
try { db.exec('ALTER TABLE asignaciones ADD COLUMN resumen TEXT'); } catch {}
try { db.exec('ALTER TABLE citas ADD COLUMN recordatorio INTEGER DEFAULT 0'); } catch {} // 0 pendiente, 1 enviado, -1 no corresponde

// Texto sin tildes y en minúscula, para buscar palabras en los mensajes
db.function('norm', { deterministic: true }, (t) => t == null ? null : String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());

export const q = {
  listSessions: db.prepare('SELECT * FROM sessions ORDER BY created_at'),
  getSession: db.prepare('SELECT * FROM sessions WHERE id = ?'),
  addSession: db.prepare('INSERT INTO sessions (id, name, created_at) VALUES (?, ?, ?)'),
  setSessionPhone: db.prepare('UPDATE sessions SET phone = ? WHERE id = ?'),
  renameSession: db.prepare('UPDATE sessions SET name = ? WHERE id = ?'),
  delSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
  delSessionChats: db.prepare('DELETE FROM chats WHERE session_id = ?'),
  delSessionMsgs: db.prepare('DELETE FROM messages WHERE session_id = ?'),
  delSessionContacts: db.prepare('DELETE FROM contacts WHERE session_id = ?'),

  upsertContact: db.prepare(`INSERT INTO contacts (session_id, jid, name) VALUES (@session_id, @jid, @name)
    ON CONFLICT(session_id, jid) DO UPDATE SET name = COALESCE(excluded.name, contacts.name)`),
  getContact: db.prepare('SELECT name FROM contacts WHERE session_id = ? AND jid = ?'),

  getChat: db.prepare('SELECT * FROM chats WHERE session_id = ? AND jid = ?'),
  upsertChat: db.prepare(`INSERT INTO chats (session_id, jid, name, is_group, last_ts, last_preview, last_from_me, unread)
    VALUES (@session_id, @jid, @name, @is_group, @last_ts, @last_preview, @last_from_me, @unread)
    ON CONFLICT(session_id, jid) DO UPDATE SET
      name = COALESCE(excluded.name, chats.name),
      is_group = excluded.is_group,
      last_ts = CASE WHEN excluded.last_ts >= chats.last_ts THEN excluded.last_ts ELSE chats.last_ts END,
      last_preview = CASE WHEN excluded.last_ts >= chats.last_ts THEN excluded.last_preview ELSE chats.last_preview END,
      last_from_me = CASE WHEN excluded.last_ts >= chats.last_ts THEN excluded.last_from_me ELSE chats.last_from_me END,
      unread = chats.unread + excluded.unread`),
  setChatName: db.prepare('UPDATE chats SET name = ? WHERE session_id = ? AND jid = ?'),
  resetUnread: db.prepare('UPDATE chats SET unread = 0 WHERE session_id = ? AND jid = ?'),
  setUnread: db.prepare('UPDATE chats SET unread = ? WHERE session_id = ? AND jid = ?'),
  // Arreglo del historial: queda leído en el CRM todo chat donde la última palabra la tuvo una persona (desde el celular o el panel)
  // o donde el último mensaje del cliente ya figura como leído (tildes azules del celular)
  limpiarLeidos: db.prepare(`UPDATE chats SET unread = 0 WHERE unread > 0 AND (
      (SELECT m.from_me = 1 AND COALESCE(m.by_bot,0) = 0 FROM messages m WHERE m.session_id = chats.session_id AND m.jid = chats.jid ORDER BY m.ts DESC LIMIT 1)
      OR (SELECT m.status >= 4 FROM messages m WHERE m.session_id = chats.session_id AND m.jid = chats.jid AND m.from_me = 0 ORDER BY m.ts DESC LIMIT 1))`),
  listChats: db.prepare(`SELECT c.*, s.name AS session_name, b.paused_until, b.needs_human,
      (SELECT m.id FROM messages m WHERE m.session_id = c.session_id AND m.jid = c.jid ORDER BY m.ts DESC LIMIT 1) AS last_id,
      (SELECT m.status FROM messages m WHERE m.session_id = c.session_id AND m.jid = c.jid ORDER BY m.ts DESC LIMIT 1) AS last_status,
      e.etapa, e.updated_at AS etapa_at,
      (SELECT o.origen FROM chat_origen o WHERE o.session_id = c.session_id AND o.jid = c.jid) AS origen,
      (SELECT o.detalle FROM chat_origen o WHERE o.session_id = c.session_id AND o.jid = c.jid) AS origen_detalle,
      (SELECT o.auto FROM chat_origen o WHERE o.session_id = c.session_id AND o.jid = c.jid) AS origen_auto,
      a.vendedor, a.asignado_at, a.respondido_at, a.externo, (SELECT sv.name FROM sessions sv WHERE sv.id = a.vendedor) AS vendedor_nombre
    FROM chats c
    JOIN sessions s ON s.id = c.session_id
    LEFT JOIN chat_bot b ON b.session_id = c.session_id AND b.jid = c.jid
    LEFT JOIN chat_etapa e ON e.session_id = c.session_id AND e.jid = c.jid
    LEFT JOIN asignaciones a ON a.session_id = c.session_id AND a.jid = c.jid
    WHERE (@session_id IS NULL OR c.session_id = @session_id) AND c.last_ts > 0
    ORDER BY c.last_ts DESC LIMIT @limit`),

  insertMsg: db.prepare(`INSERT INTO messages (session_id, id, jid, from_me, sender_name, ts, type, text, media_file, media_mime, file_name, seconds, ptt, status, raw, by_bot)
    VALUES (@session_id, @id, @jid, @from_me, @sender_name, @ts, @type, @text, @media_file, @media_mime, @file_name, @seconds, @ptt, @status, @raw, @by_bot)
    ON CONFLICT(session_id, id) DO NOTHING`),
  getMsg: db.prepare('SELECT * FROM messages WHERE session_id = ? AND id = ?'),
  setMsgMedia: db.prepare('UPDATE messages SET media_file = ?, media_mime = ? WHERE session_id = ? AND id = ?'),
  setMsgStatus: db.prepare('UPDATE messages SET status = MAX(COALESCE(status, 0), ?) WHERE session_id = ? AND id = ?'),
  setMsgText: db.prepare('UPDATE messages SET text = ? WHERE session_id = ? AND id = ?'),
  listMsgs: db.prepare(`SELECT m.session_id, m.id, m.jid, m.from_me, m.sender_name, m.ts, m.type, m.text, m.media_file, m.media_mime, m.file_name, m.seconds, m.ptt, m.status, m.by_bot, m.enviado_por,
      f.estado AS market_estado, f.detalle AS market_detalle
    FROM messages m LEFT JOIN fotos_market f ON f.session_id = m.session_id AND f.msg_id = m.id
    WHERE m.session_id = ? AND m.jid = ? AND m.ts < ? ORDER BY m.ts DESC LIMIT ?`),
  setFotoMarket: db.prepare(`INSERT INTO fotos_market (session_id, msg_id, jid, estado, detalle, at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(session_id, msg_id) DO UPDATE SET estado=excluded.estado, detalle=excluded.detalle, at=excluded.at`),

  getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
  setSetting: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),

  getBot: db.prepare('SELECT * FROM chat_bot WHERE session_id = ? AND jid = ?'),
  setBot: db.prepare(`INSERT INTO chat_bot (session_id, jid, paused_until, needs_human, reason) VALUES (@session_id, @jid, @paused_until, @needs_human, @reason)
    ON CONFLICT(session_id, jid) DO UPDATE SET paused_until = excluded.paused_until, needs_human = excluded.needs_human, reason = excluded.reason, recordado = 0`),
  setRecordado: db.prepare('UPDATE chat_bot SET recordado = 1 WHERE session_id = ? AND jid = ?'),

  addCita: db.prepare(`INSERT INTO citas (session_id, jid, nombre, telefono, fecha, hora, motivo, vehiculo, notas, estado, created_at)
    VALUES (@session_id, @jid, @nombre, @telefono, @fecha, @hora, @motivo, @vehiculo, @notas, 'pendiente', @created_at)`),
  getCita: db.prepare('SELECT * FROM citas WHERE id = ?'),
  listCitas: db.prepare(`SELECT c.*, s.name AS session_name FROM citas c LEFT JOIN sessions s ON s.id = c.session_id
    ORDER BY c.fecha DESC, c.hora DESC LIMIT 500`),
  citasDeChat: db.prepare(`SELECT * FROM citas WHERE session_id = ? AND jid = ? AND estado IN ('pendiente','confirmada') ORDER BY fecha, hora`),
  citasDelSlot: db.prepare(`SELECT COUNT(*) AS n FROM citas WHERE fecha = ? AND hora = ? AND estado IN ('pendiente','confirmada')`),
  citasDelDia: db.prepare(`SELECT hora FROM citas WHERE fecha = ? AND COALESCE(estado,'pendiente') IN ('pendiente','confirmada')`),
  setCitaEstado: db.prepare('UPDATE citas SET estado = ? WHERE id = ?'),
  citasParaRecordar: db.prepare(`SELECT * FROM citas WHERE estado IN ('pendiente','confirmada') AND COALESCE(recordatorio,0) = 0 AND fecha BETWEEN ? AND ?`),
  setRecordatorio: db.prepare('UPDATE citas SET recordatorio = ? WHERE id = ?'),
  setSeguimiento: db.prepare(`INSERT INTO seguimientos (session_id, jid, tipo, at, estado, nombre) VALUES (?,?,?,?,?,?)
    ON CONFLICT(session_id, jid, tipo) DO UPDATE SET at=excluded.at, estado=excluded.estado, nombre=COALESCE(excluded.nombre, seguimientos.nombre)`),
  setSeguimientoEstado: db.prepare(`UPDATE seguimientos SET estado = ? WHERE session_id = ? AND jid = ? AND tipo = ? AND estado = 'pendiente'`),
  getReinicio: db.prepare('SELECT at FROM reinicios WHERE session_id = ? AND jid = ?'),
  setReinicio: db.prepare('INSERT INTO reinicios (session_id, jid, at) VALUES (?,?,?) ON CONFLICT(session_id, jid) DO UPDATE SET at = excluded.at'),
  delLead: db.prepare('DELETE FROM leads WHERE session_id = ? AND jid = ?'),
  delSeguimientos: db.prepare('DELETE FROM seguimientos WHERE session_id = ? AND jid = ?'),
  delBot: db.prepare('DELETE FROM chat_bot WHERE session_id = ? AND jid = ?'),
  setEtapa: db.prepare(`INSERT INTO chat_etapa (session_id, jid, etapa, updated_at, updated_by) VALUES (?,?,?,?,?)
    ON CONFLICT(session_id, jid) DO UPDATE SET etapa = excluded.etapa, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
  delEtapa: db.prepare('DELETE FROM chat_etapa WHERE session_id = ? AND jid = ?'),
  moverEtapa: db.prepare('UPDATE chat_etapa SET etapa = ? WHERE etapa = ?'),
  borrarEtapaDe: db.prepare('DELETE FROM chat_etapa WHERE etapa = ?'),
  autosChat: db.prepare('SELECT * FROM autos_chat WHERE session_id = ? AND jid = ? ORDER BY at'),
  autoActual: db.prepare('SELECT * FROM autos_chat WHERE session_id = ? AND jid = ? ORDER BY at DESC LIMIT 1'),
  setAutoChat: db.prepare(`INSERT INTO autos_chat (session_id, jid, stock_id, auto, at) VALUES (?,?,?,?,?)
    ON CONFLICT(session_id, jid, stock_id) DO UPDATE SET auto = excluded.auto, at = excluded.at`),
  delAutosChat: db.prepare('DELETE FROM autos_chat WHERE session_id = ? AND jid = ?'),
  prevMsg: db.prepare('SELECT ts FROM messages WHERE session_id = ? AND jid = ? AND id <> ? AND ts <= ? ORDER BY ts DESC LIMIT 1'),
  setSeguimientoForzar: db.prepare(`UPDATE seguimientos SET estado = ? WHERE session_id = ? AND jid = ? AND tipo = ?`),
  seguimientosVencidos: db.prepare(`SELECT * FROM seguimientos WHERE tipo = ? AND estado = 'pendiente' AND at <= ?`),
  cancelCitasChat: db.prepare(`UPDATE citas SET estado = 'cancelada' WHERE session_id = ? AND jid = ? AND estado IN ('pendiente','confirmada')`),

  getLead: db.prepare('SELECT * FROM leads WHERE session_id = ? AND jid = ?'),
  upsertLead: db.prepare(`INSERT INTO leads (session_id, jid, nombre, interes, vehiculo_interes, presupuesto, usado_entrega, financiacion, notas, updated_at)
    VALUES (@session_id, @jid, @nombre, @interes, @vehiculo_interes, @presupuesto, @usado_entrega, @financiacion, @notas, @updated_at)
    ON CONFLICT(session_id, jid) DO UPDATE SET
      nombre = COALESCE(excluded.nombre, leads.nombre), interes = COALESCE(excluded.interes, leads.interes),
      vehiculo_interes = COALESCE(excluded.vehiculo_interes, leads.vehiculo_interes), presupuesto = COALESCE(excluded.presupuesto, leads.presupuesto),
      usado_entrega = COALESCE(excluded.usado_entrega, leads.usado_entrega), financiacion = COALESCE(excluded.financiacion, leads.financiacion),
      notas = COALESCE(excluded.notas, leads.notas), updated_at = excluded.updated_at`),
  listLeads: db.prepare(`SELECT l.*, s.name AS session_name FROM leads l LEFT JOIN sessions s ON s.id = l.session_id ORDER BY l.updated_at DESC LIMIT 500`),
};

export default db;
