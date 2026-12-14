// CELULARES PROTEGIDOS (14/12/2026)
// Un celular protegido (por ejemplo el de Adrián) no se ve en el ARM sin verificación en 2 pasos:
// quien quiera verlo pide un código, al número de verificación le llega por WhatsApp y recién con ese código
// se desbloquea, solo para ese usuario y por unas horas. Los bots (ARA, Laila, Lolo, recontacto, embudo,
// Vigilante) no trabajan en esos celulares.
// El celular cuyo número termine en uno de "telefonos" queda protegido solo, desde que se conecta.
import crypto from 'crypto';
import db, { q } from './db.js';

const TEL_ADRIAN = '5493513454412';
const HORAS = 8;                 // cuánto dura el desbloqueo
const VENCE_CODIGO = 5 * 60e3;   // el código sirve 5 minutos
const INTENTOS = 5;

db.exec(`CREATE TABLE IF NOT EXISTS privado_accesos (clave TEXT, session_id TEXT, hasta INTEGER, PRIMARY KEY (clave, session_id))`);
const st = {
  get: db.prepare('SELECT hasta FROM privado_accesos WHERE clave = ? AND session_id = ?'),
  set: db.prepare('INSERT INTO privado_accesos (clave, session_id, hasta) VALUES (?,?,?) ON CONFLICT(clave, session_id) DO UPDATE SET hasta = excluded.hasta'),
  del: db.prepare('DELETE FROM privado_accesos WHERE clave = ? AND session_id = ?'),
};

const digitos = (t) => String(t || '').replace(/\D/g, '');
const norm = (t) => { let d = digitos(t); if (d.length === 10) d = '549' + d; else if (d.startsWith('54') && !d.startsWith('549')) d = '549' + d.slice(2); return d; };

export function getConfig() {
  let v = {}; try { v = JSON.parse(q.getSetting.get('privado')?.value || '{}'); } catch {}
  return { telefonos: [TEL_ADRIAN], sesiones: {}, ...v };   // sesiones: { sid: telefonoDeVerificación }
}
export function saveConfig(b = {}) {
  const c = getConfig();
  if (Array.isArray(b.telefonos)) c.telefonos = b.telefonos.map(norm).filter(x => x.length >= 12);
  if (b.sesiones && typeof b.sesiones === 'object') c.sesiones = Object.fromEntries(Object.entries(b.sesiones).filter(([, t]) => norm(t).length >= 12).map(([s, t]) => [s, norm(t)]));
  q.setSetting.run('privado', JSON.stringify(c));
  return c;
}

// Número al que se manda el código (null = el celular no es protegido)
const cache = new Map();   // sid -> { t, tel } (se consulta muchísimo: en cada evento en vivo)
export function telDe(sid) {
  if (!sid) return null;
  const c0 = cache.get(sid);
  if (c0 && Date.now() - c0.t < 10e3) return c0.tel;
  const c = getConfig();
  let tel = c.sesiones[sid] || null;
  if (!tel) {
    const propio = digitos(q.getSession.get(sid)?.phone).slice(-10);
    if (propio) tel = c.telefonos.find(t => t.slice(-10) === propio) || null;
  }
  cache.set(sid, { t: Date.now(), tel });
  return tel;
}
export const esPrivado = (sid) => !!telDe(sid);
export const privados = () => q.listSessions.all().map(s => s.id).filter(esPrivado);

// El acceso es por NAVEGADOR (cookie crm_dev), no por usuario: varios usan el mismo login de admin
// y el desbloqueo de uno no tiene que abrirle el celular a los demás.
const claveDe = (user) => (user?.admin ? 'admin' : 'u.' + (user?.sid || '')) + '|' + (user?.dev || 'sin-dispositivo');
// 14/12/2026: los accesos dados antes de este cambio eran para todos los admins: se borran una vez
if (!q.getSetting.get('privado_v2')) { db.exec('DELETE FROM privado_accesos'); q.setSetting.run('privado_v2', '1'); }
export function desbloqueado(user, sid) {
  if (!esPrivado(sid)) return true;
  if (!user?.dev) return false;
  const r = st.get.get(claveDe(user), sid);
  return !!r && r.hasta > Date.now();
}
export function hastaCuando(user, sid) { return st.get.get(claveDe(user), sid)?.hasta || 0; }
export function bloquear(user, sid) { st.del.run(claveDe(user), sid); }

const codigos = new Map();   // clave|sid -> { hash, vence, intentos }
const hash = (c) => crypto.createHash('sha256').update(String(c)).digest('hex');
const enmascarar = (t) => '+' + t.slice(0, 2) + ' ' + t.slice(2, 3) + ' ' + t.slice(3, 6) + ' ••• ' + t.slice(-2);

export async function pedirCodigo(user, sid, enviarA, quien = '') {
  const tel = telDe(sid);
  if (!tel) throw new Error('Ese celular no está protegido');
  const k = claveDe(user) + '|' + sid;
  const prev = codigos.get(k);
  if (prev && Date.now() - prev.pedido < 30e3) throw new Error('Esperá unos segundos antes de pedir otro código');
  const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  codigos.set(k, { hash: hash(codigo), vence: Date.now() + VENCE_CODIGO, intentos: 0, pedido: Date.now() });
  const nombre = q.getSession.get(sid)?.name || 'protegido';
  const hora = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Cordoba' });
  await enviarA(tel, `🔐 *Código para ver el celular ${nombre} en el ARM:* ${codigo}\n\nLo pidió: ${quien || 'el administrador'} a las ${hora}. Vence en 5 minutos.\nSi no fuiste vos quien lo autorizó, no lo compartas.`);
  console.log(`🔐 Código pedido para ver ${nombre} (${quien || claveDe(user)})`);
  return { enviadoA: enmascarar(tel), venceEn: VENCE_CODIGO / 1000 };
}

export function verificar(user, sid, codigo) {
  const k = claveDe(user) + '|' + sid;
  const c = codigos.get(k);
  if (!c || c.vence < Date.now()) { codigos.delete(k); throw new Error('El código venció o no se pidió. Pedí uno nuevo.'); }
  if (++c.intentos > INTENTOS) { codigos.delete(k); throw new Error('Demasiados intentos. Pedí un código nuevo.'); }
  const ok = crypto.timingSafeEqual(Buffer.from(hash(digitos(codigo))), Buffer.from(c.hash));
  if (!ok) throw new Error(`Código incorrecto (${INTENTOS - c.intentos} intentos más)`);
  codigos.delete(k);
  const hasta = Date.now() + HORAS * 3600e3;
  st.set.run(claveDe(user), sid, hasta);
  console.log(`🔓 ${q.getSession.get(sid)?.name} desbloqueado para ${claveDe(user)} por ${HORAS} h`);
  return { ok: true, hasta };
}
