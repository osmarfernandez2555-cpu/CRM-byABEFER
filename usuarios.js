// ENTRAR CON EL MAIL: los usuarios y las claves son los de los accesos de TUTU (panel tutu-appshet, entrar.js).
// Acá no se guarda ninguna clave: la persona se identifica allá y vuelve con un código de un solo uso, que se cambia
// por una llave firmada. La llave queda en una cookie de este equipo (180 días) y cada 5 minutos se pregunta si sigue
// valiendo: una baja o un cambio de clave la cierran. Es el mismo sistema de Cierre de ventas, Peritajes y Créditos.
//
// Qué ve cada uno en el ARM (arm_personas.acceso; lo cambia un administrador en ☰ → Usuarios):
//   administra → todo, con la configuración      todo → todos los celulares, sin la configuración
//   <id de un celular> → solo ese celular        nada → no entra
// Sin elegir: administrador de los accesos = administra; "todo menos administración" = todo; y el resto, el celular
// que se llame igual que la persona. Si no hay ninguno, no entra hasta que se lo asignen.
import crypto from 'crypto';
import db, { q } from './db.js';

const PANEL = (process.env.PANEL_URL || 'https://tutu-appshet-production.up.railway.app').replace(/\/+$/, '');
const WEB = 'arm', DIAS = 180, REVISAR = 5 * 60e3, SIN_PANEL = 24 * 3600e3;
export const soloMail = () => process.env.SOLO_MAIL !== '0';   // SOLO_MAIL=0 en Railway vuelve a aceptar las contraseñas de antes

db.exec(`CREATE TABLE IF NOT EXISTS arm_personas (mail TEXT PRIMARY KEY, nombre TEXT, perfil TEXT, acceso TEXT, visto INTEGER);
CREATE TABLE IF NOT EXISTS registro (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, mail TEXT, nombre TEXT, accion TEXT, session_id TEXT, jid TEXT);
CREATE INDEX IF NOT EXISTS idx_registro_ts ON registro(ts);`);
const st = {
  ver: db.prepare('SELECT * FROM arm_personas WHERE mail = ?'),
  visto: db.prepare(`INSERT INTO arm_personas (mail, nombre, perfil, visto) VALUES (?,?,?,?)
    ON CONFLICT(mail) DO UPDATE SET nombre = excluded.nombre, perfil = excluded.perfil, visto = excluded.visto`),
  todas: db.prepare('SELECT * FROM arm_personas ORDER BY nombre'),
  acceso: db.prepare('UPDATE arm_personas SET acceso = ? WHERE mail = ?'),
  anotar: db.prepare('INSERT INTO registro (ts, mail, nombre, accion, session_id, jid) VALUES (?,?,?,?,?,?)'),
  mensaje: db.prepare('UPDATE messages SET enviado_por = ? WHERE session_id = ? AND id = ?'),
};

const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
function celularDe(p) {
  const ses = q.listSessions.all();
  for (const n of [norm(p.vendedor), norm(p.nombre), norm(p.nombre).split(' ')[0]]) {
    const c = n ? ses.filter(s => norm(s.name) === n) : [];
    if (c.length === 1) return c[0].id;
  }
  return null;
}
// persona de los accesos → usuario del ARM (o null si todavía no tiene qué ver)
export function usuarioDePersona(p) {
  const base = { mail: p.usuario, nombre: p.nombre };
  if (p.admin) return { ...base, admin: true, config: true, sid: null };
  const a = st.ver.get(p.usuario)?.acceso || (p.todas ? 'todo' : celularDe(p) || 'nada');
  if (a === 'administra') return { ...base, admin: true, config: true, sid: null };
  if (a === 'todo') return { ...base, admin: true, config: false, sid: null };
  return a !== 'nada' && q.getSession.get(a) ? { ...base, admin: false, config: false, sid: a } : null;
}

const cookie = (h, k) => { const m = new RegExp('(?:^|;\\s*)' + k + '=([^;]+)').exec(h || ''); return m ? m[1] : ''; };
const poner = (req, k, v, seg) => `${k}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seg}${req.get('x-forwarded-proto') === 'https' ? '; Secure' : ''}`;
const pedir = (ruta, cuerpo) => fetch(PANEL + ruta, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ web: WEB, ...cuerpo }), signal: AbortSignal.timeout(12000) });
// Solo rutas de esta misma web (con su #chat=…): no se puede usar para mandar a nadie a otra dirección
const interna = (x) => (/^\/(?![/\\])[^\s\\]{0,300}$/.test(String(x || '')) && !/^\/entrar/.test(x) ? String(x) : '/');

const vistos = new Map();   // llave → { persona, t }
function recordar(llave, persona) {
  if (vistos.size > 500) vistos.clear();
  vistos.set(llave, { persona, t: Date.now() });
  st.visto.run(persona.usuario, persona.nombre, JSON.stringify({ vendedor: persona.vendedor, todas: !!persona.todas, admin: !!persona.admin }), Math.floor(Date.now() / 1000));
  return persona;
}
// Quién es, según la cookie. null = no entró con su mail (o ya no está habilitado)
export async function personaDe(cookies) {
  const llave = cookie(cookies, 'sesion'); if (!llave) return null;
  const v = vistos.get(llave); if (v && Date.now() - v.t < REVISAR) return v.persona;
  let r; try { r = await pedir('/api/entrar/vigente', { llave }); } catch { r = null; }
  if (r?.ok) return recordar(llave, (await r.json()).persona);
  if (r?.status === 401) { vistos.delete(llave); return null; }
  if (v && Date.now() - v.t < SIN_PANEL) return v.persona;   // el panel no contesta: quien ya estaba adentro sigue
  const e = new Error('No se pudo comprobar tu usuario. Probá de nuevo en un minuto.'); e.status = 503; throw e;
}

// Queda anotado quién hizo cada cambio (sin el contenido del mensaje)
export function anotar(req) {
  if (!req.user?.mail || req.method === 'GET') return;
  const b = req.body || {}, ruta = (req.route?.path || req.path);
  if (['/api/read', '/api/new-chat'].includes(ruta)) return;
  try { st.anotar.run(Math.floor(Date.now() / 1000), req.user.mail, req.user.nombre, req.method + ' ' + ruta, b.session || b.session_id || req.params?.sid || null, b.jid || null); } catch (e) { console.error('[registro]', e.message); }
}
export const firmarMensaje = (sid, id, nombre) => { if (id && nombre) st.mensaje.run(nombre, sid, id); };

export function montar({ app, soloConfig, cerrarSockets }) {
  app.get('/entrar', (req, res) => {
    const estado = crypto.randomBytes(16).toString('hex');
    res.set('cache-control', 'no-store').set('set-cookie', poner(req, 'ingreso', estado + '.' + encodeURIComponent(interna(req.query.ir)), 900));
    res.redirect(`${PANEL}/entrar?web=${WEB}&estado=${estado}${req.query.otro === undefined ? '' : '&otro=1'}`);
  });
  app.get('/entrar/listo', async (req, res) => {
    res.set('cache-control', 'no-store').set('referrer-policy', 'no-referrer');
    const [estado, ir] = cookie(req.headers.cookie, 'ingreso').split('.');
    if (!estado || estado !== req.query.estado || !/^[a-f0-9]{64}$/.test(String(req.query.codigo || ''))) return res.redirect('/');
    try {
      const r = await pedir('/api/entrar/canje', { codigo: req.query.codigo }); if (!r.ok) return res.redirect('/');
      const { llave, persona } = await r.json(); recordar(llave, persona);
      res.set('set-cookie', [poner(req, 'sesion', llave, DIAS * 86400), poner(req, 'ingreso', '', 0)]);
      let a = '/'; try { a = interna(decodeURIComponent(ir || '')); } catch {}
      res.redirect(a);
    } catch (e) { console.error('[entrar]', e.message); res.status(502).type('text').send('No se pudo completar el ingreso. Volvé a probar en un minuto.'); }
  });
  app.get('/api/usuarios', soloConfig, (req, res) => res.json({
    celulares: q.listSessions.all().map(s => ({ id: s.id, name: s.name })),
    personas: st.todas.all().map(p => {
      const f = JSON.parse(p.perfil || '{}'), u = usuarioDePersona({ usuario: p.mail, nombre: p.nombre, ...f });
      return { mail: p.mail, nombre: p.nombre, fijo: !!f.admin, elegido: p.acceso || '', visto: p.visto, ve: !u ? 'nada' : u.config ? 'administra' : u.admin ? 'todo' : u.sid };
    }),
  }));
  app.put('/api/usuarios/:mail', soloConfig, (req, res) => {
    const mail = String(req.params.mail).trim().toLowerCase(), a = String(req.body?.acceso || '');
    let p = st.ver.get(mail);
    if (a && !['administra', 'todo', 'nada'].includes(a) && !q.getSession.get(a)) return res.status(400).json({ error: 'No existe ese celular' });
    if (!p) {   // se puede dejar elegido antes de que entre por primera vez
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return res.status(400).json({ error: 'Escribí el mail completo' });
      st.visto.run(mail, String(req.body?.nombre || mail.split('@')[0]).slice(0, 60), '{}', null); p = { mail };
    }
    st.acceso.run(a || null, p.mail); cerrarSockets(p.mail);
    res.json({ ok: true });
  });
  app.get('/api/registro', soloConfig, (req, res) => res.json(db.prepare('SELECT ts, mail, nombre, accion, session_id, jid FROM registro ORDER BY id DESC LIMIT ?').all(Math.min(+req.query.limit || 200, 1000))));
}
