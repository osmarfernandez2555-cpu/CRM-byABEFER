// Conexión del CRM/ARA con Ruthina y Tutu Market (lo que antes hacían los bots de venta y consignas):
//  1. Fotos que mandan los clientes  -> Tutu Market (Ruthina las mira con IA: solo se publican fotos de vehículos)
//  2. Auto que quiere consignar/vender -> stock de Ruthina (estado "A revisar")
//  3. Cliente que quiere comprar       -> tarjeta de cliente en Ruthina (buscador de clientes / matches)
//
// Variables de entorno (Railway):
//   MARKET_KEY   la misma que en Ruthina (compara-conejo). Sin ella no se suben fotos al Market.
//   RUTHINA_URL  (opcional) por defecto https://compara-conejo-production.up.railway.app
//   RUTHINA_SYNC=0  apaga todo esto
import db, { q } from './db.js';
import { EventEmitter } from 'events';
import { agenteDe } from './agentes.js';
export const eventos = new EventEmitter();

db.exec(`CREATE TABLE IF NOT EXISTS ruthina_envios (
  session_id TEXT NOT NULL, jid TEXT NOT NULL, tipo TEXT NOT NULL, ruthina_id INTEGER, updated_at INTEGER,
  PRIMARY KEY (session_id, jid, tipo))`);

const activo = () => process.env.RUTHINA_SYNC !== '0';
const ruthinaUrl = () => {
  let s = {}; try { s = JSON.parse(q.getSetting.get('ara')?.value || '{}'); } catch {}
  return String(process.env.RUTHINA_URL || s.ruthinaUrl || 'https://compara-conejo-production.up.railway.app').replace(/\/+$/, '');
};
// Ruthina pide clave en todas sus rutas de datos: vale cualquiera de las dos que ya comparten las dos webs.
const conClave = (h = {}) => {
  const bot = String(process.env.RUTHINA_BOT_KEY || '').trim().replace(/^["']|["']$/g, ''), market = String(process.env.MARKET_KEY || '').trim();
  return { ...h, ...(bot ? { 'x-api-key': bot } : {}), ...(market ? { 'x-market-key': market } : {}) };
};
// Teléfono como lo guardan los bots viejos: solo dígitos, sin el 54 del país
export const telDe = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '').replace(/^54/, '');
const telValido = (t) => t.length >= 9 && t.length <= 13;
const limpio = (v) => { const s = String(v ?? '').trim(); return !s || /^(x|xx+|si\/no|n\/a|na|-|\.)$/i.test(s) ? '' : s; };
const soloNum = (v) => {
  const t = String(v ?? '').toLowerCase();
  const n = Number(t.replace(/[^\d]/g, '')) || 0;
  return String(/mill|palo/.test(t) && n > 0 && n < 10000 ? n * 1000000 : n || '');   // "5 millones" -> 5000000
};

// Las fotos de los autos las sube LAILA (Tutu Match), no ARA ni Lolo: solo se suben las de los celulares de Laila
function sesionDeAra(sid) { return agenteDe(sid) === 'laila'; }
// Para cargar compradores en Ruthina: cualquier celular donde trabaje ARA o Laila (como antes)
function sesionConAgente(sid) {
  let s = {}; try { s = JSON.parse(q.getSetting.get('ara')?.value || '{}'); } catch {}
  return !s.sessions?.length || s.sessions.includes(sid) || agenteDe(sid) !== 'ara';
}

// Qué significa cada resultado (se muestra debajo de la foto en el panel)
const DETALLE = {
  ok: 'Publicada en Tutu Market', revisar: 'En revisión manual en Tutu Market', pendiente: 'Subida, la está revisando la IA de Tutu Market',
  repetida: 'Ya estaba subida', movida: 'Pasada al auto que corresponde', tope: 'Ese cliente ya tiene 15 fotos (tope)', filtrada: 'Tutu Market la descartó: no es un vehículo',
  apagado: 'No se sube: Laila no trabaja en este celular (o RUTHINA_SYNC=0)', sin_telefono: 'No se sube: chat sin número de teléfono',
  falta_clave: 'No se sube: falta la variable MARKET_KEY en Railway', formato: 'No se sube: formato de imagen no admitido',
};
function registrar(sid, jid, msgId, res) {
  if (!msgId) return;
  const [estado, ...resto] = String(res).split(':');
  const detalle = DETALLE[estado] || (estado === 'rechazada' ? 'Tutu Market rechazó la foto: ' + resto.join(':') : estado === 'error' ? 'Error al subir: ' + resto.join(':') : res);
  q.setFotoMarket.run(sid, msgId, jid, estado, detalle, Date.now());
  eventos.emit('fotomarket', { sessionId: sid, id: msgId, estado, detalle });
}

// 1) Foto de un cliente -> Tutu Market (forzar: desde el botón del panel, sin mirar celular ni antigüedad)
export async function subirFotoMarket(sid, jid, buf, mime, msgId, { forzar = false, stockId = null } = {}) {
  const r = await subirFotoMarketReal(sid, jid, buf, mime, forzar, stockId);
  registrar(sid, jid, msgId, r);
  return r;
}
async function subirFotoMarketReal(sid, jid, buf, mime, forzar, stockId) {
  if (!activo() || (!forzar && !sesionDeAra(sid))) return 'apagado';
  const tel = telDe(jid);
  if (!jid?.endsWith('@s.whatsapp.net') || !telValido(tel)) return 'sin_telefono';
  const key = String(process.env.MARKET_KEY || '').trim();
  if (!key) { console.log('[Ruthina] Falta MARKET_KEY: la foto no se sube al Market'); return 'falta_clave'; }
  const m = String(mime || 'image/jpeg').split(';')[0];
  if (!/^image\/(jpeg|png|webp)$/.test(m)) return 'formato';
  try {
    const r = await fetch(ruthinaUrl() + '/api/market/fotos-wa', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-market-key': key },
      // stock_id: el auto que el cliente está cargando ahora en este chat (las fotos van a ese auto y no a otro suyo)
      body: JSON.stringify({ telefono: tel, mime: m, base64: Buffer.from(buf).toString('base64'), stock_id: stockId || q.autoActual.get(sid, jid)?.stock_id || null }),
      signal: AbortSignal.timeout(60000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('[Ruthina] El Market rechazó la foto:', d.error || r.status); return 'rechazada:' + (d.error || r.status); }
    const est = d.movida ? 'movida' : d.repetida ? 'repetida' : d.ignorada ? 'tope' : d.filtrada ? 'filtrada' : d.estado || 'ok';
    console.log(`[Ruthina] Foto de ${tel} -> Market: ${est}${d.filtrada ? ' (no es un vehículo, no se publica)' : ''}`);
    return est;
  } catch (e) { console.error('[Ruthina] No se pudo subir la foto:', e.message); return 'error:' + e.message; }
}

// 2) Auto que el cliente quiere vender o dejar en consignación -> stock de Ruthina
export async function cargarAutoAStock({ stockId, tel, nombre, marca, modelo, version, anio, km, precio, estadoGeneral, color, moneda, detalles, consignacion, descripcion }) {
  if (!activo()) return { ok: false, error: 'sincronización apagada' };
  tel = telDe(tel);
  const mod = limpio(modelo);
  if (!mod) return { ok: false, error: 'Falta el modelo del auto' };
  if (!telValido(tel)) return { ok: false, error: 'No tengo el teléfono del cliente' };
  const body = {
    marca: limpio(marca) || 'Sin especificar', modelo: mod, version: limpio(version), anio: limpio(anio),
    km: soloNum(km) || 0, color: limpio(color), precio: soloNum(precio) || '', moneda: moneda === 'USD' ? 'USD' : 'ARS', estado: 'A revisar',
    notas: `Cargado automático por ARA (WhatsApp). Precio pedido por el vendedor (${limpio(nombre) || 'sin nombre'}), sujeto a tasación e inspección de Tutu.`
      + (limpio(consignacion) ? ' Consignación: ' + limpio(consignacion) + '.' : '')
      + (limpio(estadoGeneral) ? ' Estado que cuenta el cliente: ' + limpio(estadoGeneral) + '.' : '')
      + (limpio(detalles) ? ' Detalles: ' + limpio(detalles) : ''),
    ubicacion: `${limpio(nombre) || 'Sin nombre'} - ${tel}`, telefono: tel,
    // Pública en Tutu Market: estado y equipamiento que contó el dueño, sin precio ni datos personales
    descripcion: limpio(descripcion).slice(0, 1500),
  };
  const key = String(process.env.MARKET_KEY || '').trim();
  try {
    // Con MARKET_KEY: cada auto del cliente es un auto aparte (con stock_id se actualiza ese mismo; sin stock_id se crea uno nuevo).
    // Sin MARKET_KEY queda el método viejo (/api/stock), que junta los autos de igual marca, modelo y año.
    const r = key
      ? await fetch(ruthinaUrl() + '/api/market/auto-wa', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-market-key': key }, body: JSON.stringify({ ...body, stock_id: stockId || null }), signal: AbortSignal.timeout(30000) })
      : await fetch(ruthinaUrl() + '/api/stock', { method: 'POST', headers: conClave({ 'Content-Type': 'application/json' }), body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const d = await r.json().catch(() => ({}));
    if (d.ok) { console.log(`[Ruthina] Auto de ${tel} cargado al stock (${d.accion}${d.id ? ' #' + d.id : ''}): ${body.marca} ${body.modelo}`); return { ok: true, accion: d.accion, id: d.id || null }; }
    console.error('[Ruthina] Error al cargar el auto:', d.error || r.status);
    return { ok: false, error: d.error || 'Ruthina respondió ' + r.status };
  } catch (e) { console.error('[Ruthina] No se pudo cargar el auto:', e.message); return { ok: false, error: e.message }; }
}

// Datos que ARA ya juntó de este cliente: DNI y resultado del crédito (titular y segundo DNI) y la cita agendada.
export function datosCompletos(sid, jid) {
  const out = { dniTitular: '', sexo: '', garante: null, lineas: [], visita: '' };
  try {
    const filas = db.prepare('SELECT * FROM creditos WHERE session_id=? AND jid=? ORDER BY id DESC').all(sid, jid);
    const ultimo = (rol) => filas.find(f => (f.rol || 'titular') === rol);
    const dniDe = (f) => { const c = String(f.cuil || '').replace(/\D/g, ''); return c.length === 11 ? c.slice(2, 10) : String(f.documento || '').replace(/\D/g, ''); };
    const sexoDe = (f) => { const c = String(f.cuil || '').replace(/\D/g, ''); return c.startsWith('20') ? 'M' : c.startsWith('27') ? 'F' : ''; };
    const estadoTxt = (f) => {
      let bancos = []; try { bancos = JSON.parse(f.bancos || '[]'); } catch {}
      if (f.resultado === 'califica') return 'CRÉDITO APROBADO' + (bancos.length ? ' (' + bancos.join(', ') + ')' : '');
      if (f.resultado === 'no_califica') return 'NO califica';
      return f.estado === 'final' ? 'a revisar por un asesor' : 'consultando en los bancos';
    };
    const t = ultimo('titular'), g = ultimo('segundo');
    if (t) {
      out.dniTitular = dniDe(t); out.sexo = sexoDe(t);
      out.lineas.push(`💳 Titular${t.nombre ? ' ' + t.nombre : ''} (DNI ${dniDe(t)}): ${estadoTxt(t)}`);
    }
    if (g) {
      out.garante = { dni: dniDe(g), nombre: g.nombre || '' };
      out.lineas.push(`💳 Segundo DNI / garante${g.nombre ? ' ' + g.nombre : ''} (DNI ${dniDe(g)}): ${estadoTxt(g)}`);
    }
    const citas = q.citasDeChat.all(sid, jid) || [];
    if (!citas.length) {   // visita sin hora exacta: como mínimo "por la mañana" o "por la tarde"
      const v = q.getLead.get(sid, jid)?.visita;
      if (v) { out.visita = v; out.lineas.unshift(`📅 VISITA ACORDADA: ${v} en el Polo 52`); }
    }
    for (const c of citas) {
      const [a, m, d] = String(c.fecha || '').split('-');
      if (!out.visita) out.visita = `${d}/${m}/${a} a las ${c.hora} hs`;
      out.lineas.unshift(`📅 CITA AGENDADA: ${d}/${m}/${a} a las ${c.hora} hs en el Polo 52${c.motivo ? ' · ' + c.motivo : ''}${c.vehiculo ? ' · ' + c.vehiculo : ''}${c.notas ? ' · ' + c.notas : ''}`);
    }
  } catch (e) { console.error('[Ruthina] datos del cliente:', e.message); }
  return out;
}
// Cita y crédito en Observaciones de la tarjeta (reemplaza solo las líneas de ARA, no toca las de los bancos ni las del vendedor)
async function ponerObservaciones(id, lineas, visita = '') {
  if (!id) return;
  try {
    await fetch(`${ruthinaUrl()}/api/clientes/${id}`, { method: 'PATCH', headers: conClave({ 'Content-Type': 'application/json' }), body: JSON.stringify({ obs_ara: (lineas || []).join('\n'), visita_ara: visita }), signal: AbortSignal.timeout(30000) });
  } catch (e) { console.error('[Ruthina] No se pudieron poner las observaciones:', e.message); }
}

// 3) Solo la gente que quiere COMPRAR un auto (o financiar) -> tarjeta en el buscador de clientes de Ruthina, SIN asesor
//    asignado, para que Abel la derive a un vendedor. Crea o actualiza siempre la misma tarjeta.
//    Quien quiere vender/consignar NO entra acá (su auto va al stock y sus fotos al Market).
// LEAD CERRADO: ARA y Laila no pasan el lead a Ruthina mientras lo están trabajando. Recién va cuando lo dan por
// cerrado (visita agendada, derivado a un asesor, ganado) o por perdido. Las tarjetas que ya estaban en Ruthina se
// siguen actualizando normalmente.
db.exec(`CREATE TABLE IF NOT EXISTS ruthina_listos (session_id TEXT NOT NULL, jid TEXT NOT NULL, motivo TEXT, at INTEGER, PRIMARY KEY (session_id, jid))`);
const stListo = db.prepare('SELECT 1 FROM ruthina_listos WHERE session_id = ? AND jid = ?');
const stYaEnviado = db.prepare('SELECT 1 FROM ruthina_envios WHERE session_id = ? AND jid = ? AND tipo = ?');
export function leadListo(sid, jid) { return !!(stListo.get(sid, jid) || stYaEnviado.get(sid, jid, 'compra')); }
export async function marcarListo(sid, jid, motivo = '', nombreWa) {
  db.prepare('INSERT INTO ruthina_listos (session_id, jid, motivo, at) VALUES (?,?,?,?) ON CONFLICT(session_id, jid) DO UPDATE SET motivo = excluded.motivo, at = excluded.at')
    .run(sid, jid, String(motivo || '').slice(0, 200), Date.now());
  const L = q.getLead.get(sid, jid);
  if (L) return enviarClienteCompra(sid, jid, L, nombreWa || q.getChat.get(sid, jid)?.name).catch(() => false);
  return false;
}

export async function enviarClienteCompra(sid, jid, d, nombreWa) {
  if (!activo()) return false;
  if (!leadListo(sid, jid)) return false;   // todavía lo están trabajando ARA / Laila
  const tel = telDe(jid);
  if (!jid?.endsWith('@s.whatsapp.net') || !telValido(tel)) return false;
  d = d || {};
  const vende = /consign|tasa|vend/i.test(d.interes || '') || (!limpio(d.vehiculo_interes) && !!limpio(d.usado_entrega) && !/compra|financ/i.test(d.interes || ''));
  const compra = /compra|financ/i.test(d.interes || '') || !!limpio(d.vehiculo_interes);
  if (vende || !compra) return false;   // solo compradores
  const nombre = limpio(d.nombre) || limpio(nombreWa) || `Sin nombre (${tel})`;
  const modelo = limpio(d.vehiculo_interes) || 'Sin especificar';
  const etiqueta = /financ/i.test(d.interes || '') ? 'QUIERE FINANCIAR' : 'QUIERE COMPRAR';
  const body = {
    nombre, telefono: tel, modelo, presupuesto: soloNum(d.presupuesto) || '',
    notas: [`🤖 Lead de ARA / Tutu Match (WhatsApp): ${etiqueta}`, limpio(d.financiacion) && 'Financiación: ' + limpio(d.financiacion), limpio(d.notas)].filter(Boolean).join(' | '),
    tiene_permuta: limpio(d.usado_entrega) ? 'si' : 'no', auto_permuta: limpio(d.usado_entrega),
  };
  const { dniTitular, sexo, garante, lineas, visita } = datosCompletos(sid, jid);
  if (dniTitular) { body.dni = dniTitular; if (sexo) body.sexo = sexo; }
  if (garante) { body.tiene_garantes = 'si'; body.dni_garante = garante.dni; body.nombre_garante = garante.nombre || ''; }
  try {
    const previo = db.prepare('SELECT ruthina_id FROM ruthina_envios WHERE session_id=? AND jid=? AND tipo=?').get(sid, jid, 'compra');
    if (previo?.ruthina_id) {
      const pr = await fetch(`${ruthinaUrl()}/api/clientes/${previo.ruthina_id}`, { method: 'PATCH', headers: conClave({ 'Content-Type': 'application/json' }), body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
      const pd = await pr.json().catch(() => ({}));
      if (pr.ok && pd.updated !== 0) {
        db.prepare('UPDATE ruthina_envios SET updated_at=? WHERE session_id=? AND jid=? AND tipo=?').run(Date.now(), sid, jid, 'compra');
        await ponerObservaciones(previo.ruthina_id, lineas, visita);
        return true;
      }
    }
    const r = await fetch(ruthinaUrl() + '/api/clientes', { method: 'POST', headers: conClave({ 'Content-Type': 'application/json' }), body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const dd = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('[Ruthina] Error al cargar el cliente:', dd.error || r.status); return false; }
    db.prepare(`INSERT INTO ruthina_envios (session_id, jid, tipo, ruthina_id, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(session_id, jid, tipo) DO UPDATE SET ruthina_id=excluded.ruthina_id, updated_at=excluded.updated_at`).run(sid, jid, 'compra', dd.id || null, Date.now());
    console.log(`[Ruthina] Lead ${tel} cargado en Ruthina (${etiqueta}): ${nombre} · ${modelo}`);
    await ponerObservaciones(dd.id, lineas, visita);
    return true;
  } catch (e) { console.error('[Ruthina] No se pudo cargar el cliente:', e.message); return false; }
}

// Red de seguridad: cada 10 minutos carga en Ruthina a los compradores que ARA atendió y todavía no son una tarjeta,
// y actualiza las tarjetas cuyos datos cambiaron.
async function barridoLeads() {
  if (!activo()) return;
  try {
    const desde = Math.floor(Date.now() / 1000) - 2 * 86400;
    const hace15 = Math.floor(Date.now() / 1000) - 15 * 60;
    const atendidos = db.prepare(`SELECT DISTINCT session_id, jid FROM messages WHERE by_bot = 1 AND ts > ? AND jid LIKE '%@s.whatsapp.net'`).all(desde);
    let n = 0;
    for (const { session_id: sid, jid } of atendidos) {
      if (!sesionConAgente(sid)) continue;
      if (!leadListo(sid, jid)) continue;                              // ARA/Laila todavía no lo cerraron ni lo dieron por perdido
      const lead = q.getLead.get(sid, jid);
      if (!lead || !(/compra|financ/i.test(lead.interes || '') || String(lead.vehiculo_interes || '').trim())) continue;   // solo compradores
      const env = db.prepare('SELECT updated_at FROM ruthina_envios WHERE session_id=? AND jid=? AND tipo=?').get(sid, jid, 'compra');
      const ultimo = db.prepare('SELECT MAX(ts) AS t FROM messages WHERE session_id=? AND jid=?').get(sid, jid)?.t || 0;
      if (!env && ultimo > hace15) continue;                           // tarjeta nueva: se espera a que la charla termine (las ya cargadas se actualizan enseguida)
      const cambioCred = db.prepare('SELECT MAX(updated_at) AS t FROM creditos WHERE session_id=? AND jid=?').get(sid, jid)?.t || 0;
      const cambioCita = db.prepare('SELECT MAX(created_at) AS t FROM citas WHERE session_id=? AND jid=?').get(sid, jid)?.t || 0;
      if (env && Math.max(lead.updated_at || 0, cambioCred, cambioCita) * 1000 <= env.updated_at) continue; // ya está cargado y sin cambios
      const nombreWa = q.getChat.get(sid, jid)?.name || q.getContact.get(sid, jid)?.name;
      if (await enviarClienteCompra(sid, jid, lead, nombreWa)) n++;
      if (n >= 20) break;
    }
    if (n) console.log(`[Ruthina] Barrido de leads: ${n} tarjeta(s) cargadas o actualizadas`);
  } catch (e) { console.error('[Ruthina] Barrido de leads:', e.message); }
}
// Una sola vez: las tarjetas ya cargadas se actualizan con los datos completos (DNI, crédito, cita)
try {
  if (!q.getSetting.get('ruthina_resync_v2')) { db.prepare('UPDATE ruthina_envios SET updated_at = 0').run(); q.setSetting.run('ruthina_resync_v2', '1'); }
} catch (e) { console.error('[Ruthina] resync:', e.message); }
setTimeout(barridoLeads, 60 * 1000);
setInterval(barridoLeads, 10 * 60 * 1000);

// ¿El auto de este cliente está cargado en el stock de Ruthina? (sin eso las fotos no se ven en el Market)
export async function autoEnRuthina(jid) {
  const t = telDe(jid).slice(-10);
  try {
    const r = await fetch(ruthinaUrl() + '/api/stock', { headers: conClave(), signal: AbortSignal.timeout(20000) });
    const rows = await r.json();
    if (!Array.isArray(rows)) return null;
    const a = rows.find(x => String(x.telefono || '').replace(/\D/g, '').slice(-10) === t && !/vendid|baja/i.test(x.estado || ''));
    return a ? { id: a.id, auto: [a.marca, a.modelo, a.version, a.anio].filter(Boolean).join(' '), estado: a.estado } : false;
  } catch { return null; }
}

// ── Panel "Autos y fotos" del chat: ver, borrar y mover fotos entre los autos del cliente ──
async function marketReq(path, opts = {}) {
  const key = String(process.env.MARKET_KEY || '').trim();
  if (!key) throw new Error('Falta la variable MARKET_KEY en Railway');
  const r = await fetch(ruthinaUrl() + path, { ...opts, headers: { ...(opts.headers || {}), 'x-market-key': key }, signal: AbortSignal.timeout(30000) });
  return r;
}
export async function fotosDeCliente(jid) {
  const r = await marketReq('/api/market/fotos-wa/de/' + telDe(jid));
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Ruthina respondió ' + r.status);
  return d;
}
export async function fotoMarket(id) {
  const r = await marketReq('/api/market/foto/' + (parseInt(id) || 0));
  if (!r.ok) throw new Error('No existe esa foto');
  return { mime: r.headers.get('content-type') || 'image/jpeg', buf: Buffer.from(await r.arrayBuffer()) };
}
export async function accionFoto(id, accion, body) {
  const r = await marketReq(`/api/market/fotos-wa/${parseInt(id) || 0}/${accion}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.error || 'Ruthina respondió ' + r.status);
  return d;
}
export async function asignarSueltas(jid, stockId) {
  const r = await marketReq('/api/market/fotos-wa/asignar-sueltas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ telefono: telDe(jid), stock_id: stockId }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.error || 'Ruthina respondió ' + r.status);
  return d;
}
