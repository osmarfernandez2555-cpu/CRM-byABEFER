// VIGILANTE: agente que revisa todos los celulares y avisa por WhatsApp cuando un cliente
// lleva más de X minutos (por defecto 60) sin que nadie le conteste.
//  - Avisa una sola vez por cada espera (si el cliente vuelve a escribir después de que le contesten, cuenta de nuevo).
//  - Junta en un solo mensaje todos los clientes que se pasaron del tiempo.
//  - Fuera del horario configurado no manda nada: lo pendiente sale junto al abrir.
//  - Ignora grupos, difusiones, chats entre los celulares de Tutu y mensajes de cierre ("ok", "gracias", 👍).
// Además, cada 1 hora (en horario) revisa que cada celular conectado esté RECIBIENDO los mensajes en el CRM
// (ver revisarCelulares) y avisa por WhatsApp si alguno quedó "sordo" o desconectado.
import db, { q } from './db.js';
import wa from './wa.js';
import { esPrivado } from './privado.js';

const TZ = 'America/Argentina/Cordoba';
db.exec(`CREATE TABLE IF NOT EXISTS vigilante_avisos (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, last_ts INTEGER, avisado_at INTEGER, PRIMARY KEY (session_id, jid))`);

export const DEFAULTS = {
  enabled: true,
  minutos: 60,            // espera máxima sin respuesta
  desdeSesion: '',        // id del celular que manda el aviso (vacío = el de número 3516185772, "EX ARA")
  desdeNumero: '3516185772',
  destino: '3704415138',  // a quién le avisa (uno o varios, separados por coma)
  horaDesde: '08:00',     // horario en que manda avisos
  horaHasta: '21:00',
  excluir: [],            // ids de celulares que no vigila
  maxHoras: 24,           // no avisa por mensajes más viejos que esto
  revisarCelulares: true, // revisar cada tanto que los celulares reciban los mensajes
  celularesHoras: 1,      // cada cuántas horas
};

export function getConfig() {
  let v = {}; try { v = JSON.parse(q.getSetting.get('vigilante')?.value || '{}'); } catch {}
  return { ...JSON.parse(JSON.stringify(DEFAULTS)), ...v };
}
export function saveConfig(body = {}) {
  const c = getConfig();
  for (const k of Object.keys(DEFAULTS)) if (body[k] !== undefined) c[k] = body[k];
  c.minutos = Math.max(5, Math.min(1440, parseInt(c.minutos) || 60));
  c.maxHoras = Math.max(1, Math.min(168, parseInt(c.maxHoras) || 24));
  c.celularesHoras = Math.max(1, Math.min(24, parseInt(c.celularesHoras) || 1));
  c.revisarCelulares = c.revisarCelulares !== false;
  c.enabled = !!c.enabled;
  if (!Array.isArray(c.excluir)) c.excluir = [];
  q.setSetting.run('vigilante', JSON.stringify(c));
  return c;
}

const now = () => Math.floor(Date.now() / 1000);
const digitos = (t) => String(t || '').replace(/\D/g, '');
const CIERRE = /^\s*(ok+|oka+|okey|dale+|gracias+|muchas gracias|mil gracias|genial|listo|perfecto|joya|buenisimo|buenísimo|de nada|chau+|saludos|bueno|igualmente|👍|🙏|👌|😊|🙌|❤️|👏)[\s!.¡]*$/i;

function minutosAhora() {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':');
  return (+p[0] % 24) * 60 + (+p[1]);
}
const toMin = (hhmm) => { const [a, b] = String(hhmm || '0:0').split(':').map(Number); return (a || 0) * 60 + (b || 0); };
export function enHorario(c = getConfig()) {
  const m = minutosAhora(), a = toMin(c.horaDesde), b = toMin(c.horaHasta);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}

// Celular que manda los avisos
export function sesionEmisora(c = getConfig()) {
  const lista = wa.list();
  if (c.desdeSesion) return lista.find(s => s.id === c.desdeSesion) || null;
  const n = digitos(c.desdeNumero).slice(-10);
  return lista.find(s => n && digitos(s.phone).endsWith(n)) || null;
}

const espera = (seg) => {
  const m = Math.floor(seg / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} h${r ? ' ' + r + ' min' : ''}`;
};
const fmtTel = (jid) => { const d = jid.split('@')[0]; return jid.endsWith('@s.whatsapp.net') ? '+' + d : /@igc?$/.test(jid) ? 'Instagram' : /@fbc?$/.test(jid) ? 'Facebook' : 'sin número visible'; };

// Clientes esperando respuesta hace más de c.minutos (todos, avisados o no)
export function esperando(c = getConfig()) {
  const t = now();
  const telsTutu = new Set([...wa.list().map(s => digitos(s.phone).slice(-10)), ...destinos(c).map(n => n.slice(-10))].filter(Boolean));   // celulares de Tutu y quien recibe los avisos
  const rows = db.prepare(`SELECT c.session_id, c.jid, c.name, c.last_ts, c.last_preview, s.name AS session_name,
      (SELECT m.text FROM messages m WHERE m.session_id = c.session_id AND m.jid = c.jid ORDER BY m.ts DESC LIMIT 1) AS last_text,
      (SELECT m.type FROM messages m WHERE m.session_id = c.session_id AND m.jid = c.jid ORDER BY m.ts DESC LIMIT 1) AS last_type,
      a.last_ts AS avisado_ts
    FROM chats c JOIN sessions s ON s.id = c.session_id
    LEFT JOIN vigilante_avisos a ON a.session_id = c.session_id AND a.jid = c.jid
    LEFT JOIN asignaciones x ON x.session_id = c.session_id AND x.jid = c.jid
    WHERE c.last_from_me = 0 AND COALESCE(x.externo, 0) = 0 AND c.is_group = 0 AND c.last_ts BETWEEN ? AND ?
      AND (c.jid LIKE '%@s.whatsapp.net' OR c.jid LIKE '%@lid' OR c.jid LIKE '%@ig' OR c.jid LIKE '%@fb' OR c.jid LIKE '%@igc' OR c.jid LIKE '%@fbc')
    ORDER BY c.last_ts ASC`).all(t - c.maxHoras * 3600, t - c.minutos * 60).filter(r => !esPrivado(r.session_id));   // celulares protegidos: ni se nombran
  return rows.filter(r => {
    if ((c.excluir || []).includes(r.session_id)) return false;
    if (telsTutu.has(digitos(r.jid.split('@')[0]).slice(-10))) return false;   // charla entre celulares de Tutu
    if (r.last_type === 'reaction' || r.last_type === 'sticker') return false;
    if (r.last_type === 'text' && CIERRE.test(r.last_text || '')) return false;
    return true;
  }).map(r => ({ ...r, espera_seg: t - r.last_ts, avisado: (r.avisado_ts || 0) >= r.last_ts }));
}

function armarMensaje(lista, c) {
  const cab = `👁️ *VIGILANTE*\n${lista.length === 1 ? 'Hay 1 cliente' : `Hay ${lista.length} clientes`} esperando respuesta hace más de ${espera(c.minutos * 60)}:\n`;
  const items = lista.slice(0, 25).map((r, i) => {
    const prev = String(r.last_text || r.last_preview || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    return `${i + 1}. *${r.name || fmtTel(r.jid)}* (${fmtTel(r.jid)})\n   📱 ${r.session_name} · ⏱️ hace ${espera(r.espera_seg)}${prev ? `\n   «${prev}»` : ''}`;
  });
  return cab + '\n' + items.join('\n\n') + (lista.length > 25 ? `\n\n…y ${lista.length - 25} más.` : '');
}

function destinos(c) {
  return String(c.destino || '').split(/[\s,;]+/).map(digitos).filter(x => x.length >= 8).map(n => (n.length === 10 ? '549' + n : n));
}

// Mandar un WhatsApp desde el celular del Vigilante a uno o varios números (lo usan también las Tareas)
// archivo (opcional): { buf, nombre, mime } sale después del texto. Si falla, el texto ya salió: se informa en "archivo: false" y no se corta
export async function enviarA(numeros, texto, archivo = null) {
  return enviar(texto, { ...getConfig(), destino: Array.isArray(numeros) ? numeros.join(',') : numeros }, archivo);
}
async function enviar(texto, c, archivo = null) {
  const ses = sesionEmisora(c);
  if (!ses) throw new Error('No encuentro el celular que manda los avisos (EX ARA). Elegilo en la configuración del Vigilante.');
  if (ses.status !== 'open') throw new Error(`El celular ${ses.name} no está conectado`);
  const ds = destinos(c);
  if (!ds.length) throw new Error('Falta el número al que hay que avisar');
  let conArchivo = true;
  for (const n of ds) {
    let jid = n + '@s.whatsapp.net';
    try { jid = await wa.checkNumber(ses.id, n); } catch {}
    await wa.sendText(ses.id, jid, texto, { byBot: true });
    if (archivo) {
      try { await wa.sendFile(ses.id, jid, archivo.buf, archivo.mime, archivo.nombre, undefined, { byBot: true }); }
      catch (e) { conArchivo = false; console.warn('📎 No pude mandar el archivo del aviso:', e.message); }
    }
  }
  return { desde: ses.name, a: ds, ...(archivo ? { archivo: conArchivo } : {}) };
}

let corriendo = false;
export async function revisar({ forzar = false } = {}) {
  const c = getConfig();
  if (corriendo || (!c.enabled && !forzar)) return null;
  if (!forzar && !enHorario(c)) return null;
  corriendo = true;
  try {
    const nuevos = esperando(c).filter(r => !r.avisado);
    if (!nuevos.length) return { enviados: 0 };
    const r = await enviar(armarMensaje(nuevos, c), c);
    const marcar = db.prepare(`INSERT INTO vigilante_avisos (session_id, jid, last_ts, avisado_at) VALUES (?,?,?,?)
      ON CONFLICT(session_id, jid) DO UPDATE SET last_ts = excluded.last_ts, avisado_at = excluded.avisado_at`);
    for (const x of nuevos) marcar.run(x.session_id, x.jid, x.last_ts, now());
    console.log(`👁️ Vigilante: avisé ${nuevos.length} cliente(s) sin respuesta a ${r.a.join(', ')} desde ${r.desde}`);
    return { enviados: nuevos.length, ...r };
  } catch (e) {
    console.error('👁️ Vigilante:', e.message);
    throw e;
  } finally { corriendo = false; }
}

// ---------------- Revisión de los celulares (cada 1 hora) ----------------
// Para cada celular de WhatsApp conectado:
//  1) Si en la última hora otro celular del CRM le escribió (avisos de derivación, charlas internas), el mismo
//     mensaje (mismo id) tiene que estar guardado también en él. Si no llegó ninguno: está sordo.
//  2) Si no hubo esos mensajes y el celular no registró nada en las últimas 2 horas, se le manda un mensajito
//     de control desde el celular del Vigilante y a los 3 minutos se mira si llegó.
// Un celular sordo se reinicia una vez; si sigue sordo queda en amarillo en el panel y se avisa por WhatsApp
// (el aviso se repite como mucho cada 3 horas mientras siga igual).
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const yaAvisado = new Map();   // id -> epoch del último aviso por WhatsApp
let revisandoCel = false, ultimaRevision = null;

function llegadas(destino, desde, hasta) {
  const tel = digitos(destino.phone);
  if (!tel) return { enviados: 0, recibidos: 0 };
  const msgs = db.prepare(`SELECT session_id, id FROM messages WHERE jid = ? AND session_id != ? AND from_me = 1 AND ts BETWEEN ? AND ?`)
    .all(tel + '@s.whatsapp.net', destino.id, desde, hasta);
  const est = db.prepare('SELECT 1 FROM messages WHERE session_id = ? AND id = ?');
  return { enviados: msgs.length, recibidos: msgs.filter(m => est.get(destino.id, m.id)).length };
}

export async function revisarCelulares({ forzar = false } = {}) {
  const c = getConfig();
  if (revisandoCel || (!forzar && (!c.revisarCelulares || !enHorario(c)))) return null;
  revisandoCel = true;
  const t = now(), res = [];
  try {
    const emisora = sesionEmisora(c);
    const lista = wa.list().filter(s => !/^m[fi]_/.test(s.id) && !(c.excluir || []).includes(s.id));
    const aControlar = [];
    for (const s of lista) {
      if (s.status !== 'open') { res.push({ id: s.id, name: s.name, estado: s.status === 'logged_out' ? 'desvinculado' : 'desconectado' }); continue; }
      // Si en la última hora le entraron mensajes de clientes, está recibiendo: no hace falta ninguna prueba
      const entrantes = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND from_me = 0 AND ts > ?').get(s.id, t - 3600).n;
      if (entrantes) { res.push({ id: s.id, name: s.name, estado: 'ok', entrantes }); continue; }
      const r = llegadas(s, t - 3600, t - 180);
      if (r.enviados) { res.push({ id: s.id, name: s.name, estado: r.recibidos ? 'ok' : 'sordo', ...r }); continue; }
      const ultimo = db.prepare('SELECT MAX(ts) AS ts FROM messages WHERE session_id = ?').get(s.id)?.ts || 0;
      if (ultimo > t - 2 * 3600) { res.push({ id: s.id, name: s.name, estado: 'ok', actividad: true }); continue; }
      aControlar.push(s);
    }
    // Ya NO se mandan mensajes de prueba a los celulares (pedido: a los vendedores no les tiene que llegar nada de prueba).
    // Un celular sin movimiento queda como "sin movimiento" y se controla solo con los mensajes reales que le entran.
    const enviados = [];
    const pruebas = process.env.VIGILANTE_PRUEBAS === '1';
    if (!pruebas) for (const s of aControlar) res.push({ id: s.id, name: s.name, estado: 'sin control', detalle: 'sin movimiento en las últimas 2 horas' });
    for (const s of (pruebas ? aControlar : [])) {
      const desde = emisora && emisora.id !== s.id && emisora.status === 'open' ? emisora : lista.find(x => x.id !== s.id && x.status === 'open' && !wa.esSordo(x.id));
      if (!desde || !s.phone) { res.push({ id: s.id, name: s.name, estado: 'sin control', detalle: 'no hay otro celular para probarlo' }); continue; }
      try {
        const m = await wa.sendText(desde.id, digitos(s.phone) + '@s.whatsapp.net', '👁️ Control automático del ARM (podés ignorar este mensaje)', { byBot: true });
        enviados.push({ s, id: m?.id });
      } catch (e) { res.push({ id: s.id, name: s.name, estado: 'sin control', detalle: e.message }); }
    }
    if (enviados.length) await sleep(3 * 60 * 1000);
    for (const { s, id } of enviados) {
      const llego = id && db.prepare('SELECT 1 FROM messages WHERE session_id = ? AND id = ?').get(s.id, id);
      res.push({ id: s.id, name: s.name, estado: llego ? 'ok' : 'sordo', control: true });
    }
    // Resultado: marcar en el panel, reiniciar una vez y avisar
    const problemas = [];
    for (const r of res) {
      if (r.estado === 'ok') { if (wa.limpiarSordo(r.id)) console.log(`👁️ Vigilante: ${r.name} vuelve a recibir mensajes`); yaAvisado.delete(r.id); continue; }
      if (r.estado === 'sordo') {
        if (!wa.esSordo(r.id)) { wa.marcarSordo(r.id, { perdidos: r.enviados ? r.enviados - r.recibidos : 1 }); wa.reiniciar(r.id).catch(() => {}); }
        problemas.push(`• *${r.name}*: figura conectado pero no le llegan los mensajes al ARM${r.enviados ? ` (le llegaron ${r.recibidos} de ${r.enviados} en la última hora)` : ''}. Hay que volver a vincularlo (Celulares → Desconectar y escanear el QR).`);
      } else if (r.estado === 'desconectado' || r.estado === 'desvinculado') {
        problemas.push(`• *${r.name}*: ${r.estado === 'desvinculado' ? 'se desvinculó, hay que escanear el QR de nuevo' : 'está desconectado'}.`);
      }
    }
    const nuevos = res.filter(r => ['sordo', 'desconectado', 'desvinculado'].includes(r.estado) && (!yaAvisado.has(r.id) || yaAvisado.get(r.id) < t - 3 * 3600));
    if (nuevos.length && problemas.length) {
      try {
        await enviar(`📵 *VIGILANTE · CELULARES*\n${problemas.join('\n')}`, c);
        for (const r of nuevos) yaAvisado.set(r.id, t);
      } catch (e) { console.error('👁️ Vigilante celulares:', e.message); }
    }
    ultimaRevision = { at: t, resultado: res };
    console.log(`👁️ Vigilante: revisé ${res.length} celular(es) — ${res.filter(r => r.estado === 'ok').length} bien${problemas.length ? ', ' + problemas.length + ' con problemas' : ''}`);
    return ultimaRevision;
  } catch (e) { console.error('👁️ Vigilante celulares:', e.message); return null; }
  finally { revisandoCel = false; }
}
export const ultimaRevisionCelulares = () => ultimaRevision;

export async function probar() {
  const c = getConfig();
  const lista = esperando(c);
  const texto = lista.length ? armarMensaje(lista, c) + '\n\n_(mensaje de prueba)_' : '👁️ *VIGILANTE* (prueba)\nTodo al día: no hay clientes esperando respuesta hace más de ' + espera(c.minutos * 60) + '.';
  return enviar(texto, c);
}

export function startVigilante() {
  const c = getConfig();
  console.log(c.enabled ? `👁️ Vigilante: avisa a ${c.destino} si un cliente espera más de ${c.minutos} min (de ${c.horaDesde} a ${c.horaHasta})` : '👁️ Vigilante: apagado');
  setTimeout(() => revisar().catch(() => {}), 90 * 1000);       // espera que se conecten los celulares
  setInterval(() => revisar().catch(() => {}), 5 * 60 * 1000);
  // Revisión de los celulares: la primera a los 10 min de arrancar, después cada celularesHoras (1 h por defecto)
  setTimeout(() => revisarCelulares().catch(() => {}), 10 * 60 * 1000);
  let ultima = Date.now();
  setInterval(() => {
    if (Date.now() - ultima < getConfig().celularesHoras * 3600 * 1000 - 30 * 1000) return;
    ultima = Date.now();
    revisarCelulares().catch(() => {});
  }, 60 * 1000);
  if (c.revisarCelulares) console.log(`👁️ Vigilante: revisa que los celulares reciban mensajes cada ${c.celularesHoras} h`);
}
