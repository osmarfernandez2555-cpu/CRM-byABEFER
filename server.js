// CRM WhatsApp — servidor web + API + tiempo real
// Primero de todo: apagado prolijo en cada deploy y red de seguridad ante errores (ver apagado.js)
import * as apagado from './apagado.js';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import db, { q, DATA_DIR } from './db.js';
import * as limpieza from './limpieza.js';
import * as aprobaciones from './aprobaciones.js';
import { crearPapeles } from './papeles.js';
import wa from './wa.js';
import ara, { getSettings, saveSettings, DEFAULT_INSTRUCTIONS, DEFAULT_LAILA, DEFAULT_LOLO, DEFAULT_KNOWLEDGE, DEFAULT_SKILLS, startStockSync } from './ara.js';
import * as stock from './stock.js';
import * as credito from './credito.js';
import * as market from './market.js';
import * as ruthinaSync from './ruthina-sync.js';
import * as derivacion from './derivacion.js';
import * as social from './social.js';
import * as recontacto from './recontacto.js';
import * as kommo from './kommo.js';
import * as kommoBot from './kommo-bot.js';
import * as conversacion from './conversacion.js';
import fs from 'fs';
import * as vigilante from './vigilante.js';
import * as tareas from './tareas.js';
import * as origenes from './origenes.js';
import * as embudo from './embudo.js';
import { agenteDe, nombreAgente } from './agentes.js';
import * as privado from './privado.js';
import * as informe from './informe.js';
import * as informes from './informes.js';
import { enviarA } from './vigilante.js';
import * as usuarios from './usuarios.js';
// Qué agente atiende cada celular (para mostrar "ARA" o "Laila" en el panel)
const agentesPorCelular = () => Object.fromEntries(wa.list().map(x => [x.id, agenteDe(x.id)]));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.PANEL_PASSWORD || crypto.randomBytes(24).toString('hex');   // sin la variable, nadie entra con contraseña
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('crm-wa|' + PASSWORD).digest('hex');
// Usuarios del panel:
//  - Admin: contraseña PANEL_PASSWORD (variable de Railway) -> ve todos los celulares y la configuración de ARA.
//  - Vendedor: la contraseña es el NOMBRE de su celular (ej: ISMAEL, sin importar mayúsculas ni acentos) -> solo ve ese celular.
const firmar = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
const tokenDe = (sid) => (sid ? 'u.' + sid : 'admin') + '.' + firmar('panel|' + (sid || 'admin'));
const normPass = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
function usuarioDe(token) {
  const m = String(token || '').match(/^(?:admin|u\.(.+))\.([a-f0-9]{64})$/);
  if (!m) return null;
  const sid = m[1] || null;
  const esperado = firmar('panel|' + (sid || 'admin'));
  if (!crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(esperado))) return null;
  if (sid && !q.getSession.get(sid)) return null;          // se borró el celular: chau acceso
  return { admin: !sid, config: !sid, sid };
}
const cookiesDe = (h) => Object.fromEntries((h || '').split(';').map(c => c.trim().split('=').map(decodeURIComponent)));

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });
apagado.registrar({ server, io, wa, db });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 64 * 1024 * 1024 } });

// Los avisos de Meta se firman sobre el cuerpo crudo: se guarda para verificar la firma
app.use(express.json({ limit: '5mb', verify: (req, res, buf) => { if (req.originalUrl.startsWith('/webhooks/')) req.rawBody = buf; } }));
app.use(cookieParser());
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); next(); });
// El tipo de un archivo lo dice quien lo mandó por WhatsApp. Se abren en pantalla solo fotos, audios y videos; el resto (HTML, SVG, etc.) siempre se descarga.
const tipoSeguro = (res, mime, pred = 'application/octet-stream') => {
  const m = String(mime || pred).split(';')[0].trim().toLowerCase();
  const seguro = /^(image\/(jpeg|png|webp|gif|heic|heif|bmp)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/.test(m);
  res.type(seguro ? m : 'application/octet-stream'); if (!seguro) res.attachment();
  return res;
};

// Quién es: el que entró con su mail (usuarios.js) o, solo con SOLO_MAIL=0, la contraseña de antes
async function identificar(cookies) {
  const persona = await usuarios.personaDe(cookies);
  if (persona) return { persona, user: usuarios.usuarioDePersona(persona) };
  return { persona: null, user: usuarios.soloMail() ? null : usuarioDe(cookiesDe(cookies).crm_token) };
}
const guard = async (req, res, next) => {
  let quien; try { quien = await identificar(req.headers.cookie); } catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
  if (quien.persona && !quien.user) return res.status(403).json({ error: 'Tu usuario todavía no tiene un celular asignado en el ARM', sinCelular: true });
  req.user = quien.user;
  if (req.user && req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) usuarios.anotar(req); });
  if (req.user) req.user.dev = /^[a-f0-9]{32}$/.test(req.cookies?.crm_dev || '') ? req.cookies.crm_dev : null;   // navegador (para celulares protegidos)
  req.user ? next() : res.status(401).json({ error: 'No autorizado' });
};
// Cada navegador tiene su propio identificador: el desbloqueo de un celular protegido vale solo ahí
const asegurarDispositivo = (req, res) => {
  if (!req.user.dev) { req.user.dev = crypto.randomBytes(16).toString('hex'); res.cookie('crm_dev', req.user.dev, { httpOnly: true, sameSite: 'lax', secure: req.secure || req.headers['x-forwarded-proto'] === 'https', maxAge: 365 * 86400e3 }); }
};
// soloAdmin: la configuración. veTodo: además, quien ve todos los celulares sin poder configurar
const soloAdmin = (req, res, next) => guard(req, res, () => req.user.config ? next() : res.status(403).json({ error: 'Solo el administrador puede hacer esto' }));
const veTodo = (req, res, next) => guard(req, res, () => req.user.admin ? next() : res.status(403).json({ error: 'Solo el administrador puede hacer esto' }));
// El vendedor solo puede tocar su propio celular
// (o un chat de otro celular que le derivaron a él: bandeja compartida)
const propio = (req, sid, jid) => {
  if (!req.user.admin && String(sid || '') !== req.user.sid && !(jid && derivacion.puedeVer(req.user.sid, String(sid || ''), String(jid)))) {
    const e = new Error('No tenés acceso a ese celular'); e.status = 403; throw e;
  }
  // Celular protegido (ej: el de Adrián): hace falta el código que llega por WhatsApp
  if (privado.esPrivado(String(sid || '')) && !privado.desbloqueado(req.user, String(sid))) {
    const e = new Error('🔒 Celular protegido: pedí el código de verificación para verlo'); e.status = 423; throw e;
  }
  return sid;
};
const jidDeMsg = (sid, id) => q.getMsg.get(sid, id)?.jid;
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(e => {
  if (e.status !== 403) console.error(e);
  res.status(e.status || 400).json({ error: e.message || 'Error' });
});

// ---------- Login ----------
app.post('/api/login', (req, res) => {
  if (usuarios.soloMail()) return res.status(403).json({ error: 'Ahora se entra con el mail de la empresa' });
  const pw = String(req.body?.password || '');
  let token = null;
  if (pw === PASSWORD) token = tokenDe(null);
  else if (normPass(pw).length >= 2) {
    const ses = q.listSessions.all().find(x => normPass(x.name) === normPass(pw));
    if (ses) token = tokenDe(ses.id);
  }
  if (!token) return res.status(401).json({ error: 'Contraseña incorrecta' });
  res.cookie('crm_token', token, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 24 * 3600 * 1000, secure: req.secure || req.headers['x-forwarded-proto'] === 'https' });
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { res.clearCookie('crm_token'); res.clearCookie('sesion'); res.json({ ok: true }); });
app.get('/api/me', wrap(async (req, res) => {
  const { persona, user: u } = await identificar(req.headers.cookie);
  res.json({ ok: !!u, admin: !!u?.admin, config: !!u?.config, session: u?.sid || null, nombre: persona?.nombre || null, sinCelular: !!persona && !u, soloMail: usuarios.soloMail() });
}));
usuarios.montar({ app, soloConfig: soloAdmin, cerrarSockets: (mail) => io.in('m:' + mail).disconnectSockets(true) });

// ---------- Celulares ----------
app.get('/api/sessions', guard, (req, res) => res.json(wa.list().filter(x => req.user.admin || x.id === req.user.sid)
  .map(x => privado.esPrivado(x.id) ? { ...x, privado: true, desbloqueado: privado.desbloqueado(req.user, x.id), desbloqueadoHasta: privado.hastaCuando(req.user, x.id) } : x)));
// ---------- Celulares protegidos (verificación en 2 pasos por WhatsApp) ----------
const puedeIntentar = (req, sid) => { if (!req.user.admin && sid !== req.user.sid) { const e = new Error('No tenés acceso a ese celular'); e.status = 403; throw e; } };
app.post('/api/privado/:sid/codigo', guard, wrap(async (req, res) => {
  puedeIntentar(req, req.params.sid);
  asegurarDispositivo(req, res);
  res.json(await privado.pedirCodigo(req.user, req.params.sid, enviarA, req.user.admin ? 'el administrador' : q.getSession.get(req.user.sid)?.name));
}));
app.post('/api/privado/:sid/verificar', guard, wrap(async (req, res) => {
  puedeIntentar(req, req.params.sid);
  res.json(privado.verificar(req.user, req.params.sid, String(req.body?.codigo || '')));
}));
app.post('/api/privado/:sid/bloquear', guard, wrap(async (req, res) => { privado.bloquear(req.user, req.params.sid); res.json({ ok: true }); }));
// ---------- Sección Informes (solo admin) ----------
app.get('/api/informes', veTodo, (req, res) => res.json(informes.rango(req.query.desde, req.query.hasta, { sid: String(req.query.session || '') })));
app.get('/api/informes.csv', soloAdmin, (req, res) => {
  const r = informes.rango(req.query.desde, req.query.hasta, { sid: String(req.query.session || '') });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="leads_${r.desde}_a_${r.hasta}.csv"`);
  res.send(informes.csv(r));
});
app.post('/api/informes/preguntar', veTodo, wrap(async (req, res) => {
  try { res.json(await informes.preguntar(ara, req.body?.pregunta, { desde: req.body?.desde, hasta: req.body?.hasta, sid: String(req.body?.session || '') })); }
  catch (e) { res.status(400).json({ error: e.message }); }
}));
app.get('/api/informe', soloAdmin, (req, res) => res.json({ config: informe.getConfig(), texto: informe.texto() }));
app.put('/api/informe', soloAdmin, wrap(async (req, res) => res.json(informe.saveConfig(req.body || {}))));
app.post('/api/informe/enviar', soloAdmin, wrap(async (req, res) => res.json(await informe.enviar())));
app.get('/api/privado', soloAdmin, (req, res) => res.json(privado.getConfig()));
app.put('/api/privado', soloAdmin, wrap(async (req, res) => {
  // Para cambiar qué celulares están protegidos o a qué número va el código, hay que tener desbloqueados los protegidos
  if (privado.privados().some(sid => !privado.desbloqueado(req.user, sid))) { const e = new Error('🔒 Para cambiar esto primero desbloqueá el celular protegido con su código'); e.status = 423; throw e; }
  res.json(privado.saveConfig(req.body || {}));
}));
app.post('/api/sessions', soloAdmin, wrap(async (req, res) => {
  const id = wa.add((req.body?.name || '').trim() || 'Celular');
  await wa.start(id, { pairPhone: req.body?.pairPhone || undefined });
  res.json(wa.state(id));
}));
app.post('/api/sessions/:id/connect', guard, wrap(async (req, res) => {
  propio(req, req.params.id);
  if (!q.getSession.get(req.params.id)) throw new Error('No existe');
  await wa.start(req.params.id, { pairPhone: req.body?.pairPhone || undefined });
  res.json(wa.state(req.params.id));
}));
app.patch('/api/sessions/:id', soloAdmin, wrap(async (req, res) => {
  q.renameSession.run((req.body?.name || '').trim() || 'Celular', req.params.id);
  wa.emitState(req.params.id);
  res.json(wa.state(req.params.id));
}));
app.post('/api/sessions/:id/relink', soloAdmin, wrap(async (req, res) => { await wa.revincular(req.params.id, { pairPhone: req.body?.pairPhone || undefined }); res.json(wa.state(req.params.id)); }));
app.post('/api/sessions/:id/restart', soloAdmin, wrap(async (req, res) => { await wa.reiniciar(req.params.id); res.json({ ok: true }); }));
app.post('/api/sessions/:id/logout', soloAdmin, wrap(async (req, res) => { await wa.logout(req.params.id); res.json({ ok: true }); }));
app.delete('/api/sessions/:id', soloAdmin, wrap(async (req, res) => { await wa.remove(req.params.id); res.json({ ok: true }); }));

// ---------- Chats y mensajes ----------
app.get('/api/chats', guard, (req, res) => {
  const session_id = req.user.admin ? (req.query.session || null) : req.user.sid;
  if (session_id && privado.esPrivado(session_id) && !privado.desbloqueado(req.user, session_id)) return res.json([]);
  res.json(q.listChats.all({ session_id, limit: Math.min(+req.query.limit || 300, 2000) }).filter(c => !privado.esPrivado(c.session_id) || privado.desbloqueado(req.user, c.session_id)));
});
// Buscar palabras dentro de los mensajes: un resultado por chat (el mensaje más reciente que la tiene)
app.get('/api/buscar', guard, (req, res) => {
  const palabra = String(req.query.q || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (palabra.length < 3) return res.json([]);
  const session_id = req.user.admin ? (req.query.session || null) : req.user.sid;
  if (session_id && privado.esPrivado(session_id) && !privado.desbloqueado(req.user, session_id)) return res.json([]);
  const like = '%' + palabra.replace(/[\\%_]/g, '\\$&') + '%';
  const filas = db.prepare(`SELECT m.session_id, m.jid, m.ts, m.text, m.from_me, COUNT(*) AS veces
      FROM messages m
      WHERE (@sid IS NULL OR m.session_id = @sid) AND m.text IS NOT NULL AND m.jid NOT LIKE '%@g.us'
        AND m.jid != 'status@broadcast' AND norm(m.text) LIKE @like ESCAPE '\\'
      GROUP BY m.session_id, m.jid HAVING m.ts = MAX(m.ts)
      ORDER BY m.ts DESC LIMIT 200`).all({ sid: session_id, like });
  const chats = new Map(q.listChats.all({ session_id, limit: 5000 }).map(c => [c.session_id + '|' + c.jid, c]));
  res.json(filas.filter(f => !privado.esPrivado(f.session_id) || privado.desbloqueado(req.user, f.session_id))
    .map(f => ({ ...(chats.get(f.session_id + '|' + f.jid) || { session_id: f.session_id, jid: f.jid }), match_ts: f.ts, match_text: f.text, match_from_me: f.from_me, veces: f.veces })));
});
// Cierres de venta que manda la web "Cierre de venta TUTU" para que Adrián los apruebe por WhatsApp
app.post('/api/externo/cierre', wrap(async (req, res) => {
  if (!aprobaciones.claveOk(req.get('x-arm-key'))) return res.status(401).json({ error: 'Clave inválida' });
  res.json(await aprobaciones.recibir(req.body || {}));
}));
app.get('/api/messages', guard, wrap(async (req, res) => {
  const { session, jid } = req.query;
  propio(req, session, jid);
  const before = +req.query.before || Number.MAX_SAFE_INTEGER;
  const limit = Math.min(+req.query.limit || 60, 300);
  res.json(q.listMsgs.all(session, jid, before, limit).reverse());
}));
app.post('/api/read', guard, wrap(async (req, res) => {
  await wa.markRead(propio(req, req.body.session, req.body.jid), req.body.jid);
  res.json({ ok: true });
}));
app.post('/api/new-chat', guard, wrap(async (req, res) => {
  const jid = await wa.checkNumber(propio(req, req.body.session), req.body.phone || '');
  res.json({ jid });
}));

// ---------- Enviar ----------
// Deja en el mensaje quién lo mandó desde el panel y avisa a las pantallas abiertas
function firmado(req, sid, enviado) {
  const id = enviado?.id || enviado?.key?.id;
  if (id && req.user.nombre) { enviado.enviado_por = req.user.nombre; usuarios.firmarMensaje(sid, id, req.user.nombre); emitir('enviadopor', { sessionId: sid, jid: req.body.jid, id, nombre: req.user.nombre }); }
  return enviado;
}
app.post('/api/send/text', guard, wrap(async (req, res) => {
  const { session, jid, text } = req.body;
  propio(req, session, jid);
  if (!text?.trim()) throw new Error('Mensaje vacío');
  res.json(firmado(req, session, await wa.sendText(session, jid, text)));
}));
app.post('/api/send/voice', guard, upload.single('audio'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Falta el audio');
  res.json(firmado(req, req.body.session, await wa.sendVoice(propio(req, req.body.session, req.body.jid), req.body.jid, req.file.buffer)));
}));
app.post('/api/send/file', guard, upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Falta el archivo');
  const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  res.json(firmado(req, req.body.session, await wa.sendFile(propio(req, req.body.session, req.body.jid), req.body.jid, req.file.buffer, req.file.mimetype || 'application/octet-stream', name, req.body.caption || undefined)));
}));

// ---------- Media (descarga a demanda + soporte de adelantar/atrasar el audio) ----------
app.get('/media/:sid/:id', guard, wrap(async (req, res) => {
  const row = await wa.downloadMedia(propio(req, req.params.sid, jidDeMsg(req.params.sid, req.params.id)), req.params.id);
  tipoSeguro(res, row.media_mime);
  if (req.query.dl) res.attachment(row.file_name || path.basename(row.media_file));
  res.sendFile(path.join(DATA_DIR, 'media', row.media_file), { maxAge: '7d' });
}));

// ---------- ARA (bot de IA) ----------
app.get('/api/ara/settings', guard, (req, res) => {
  // El vendedor solo recibe lo que necesita el panel para mostrar si ARA atiende su chat (nada de instrucciones ni contrato)
  if (!req.user.config) { const st = getSettings(); return res.json({ enabled: st.enabled, sessions: st.sessions, testNumbers: st.testNumbers, resetNumbers: st.resetNumbers, agentes: agentesPorCelular(), limitado: true }); }
  res.json({
  ...getSettings(),
  status: { marketKey: !!String(process.env.MARKET_KEY || '').trim(), ruthinaKey: !!credito.ruthinaConfig(getSettings()).key, anthropic: !!process.env.ANTHROPIC_API_KEY, gemini: !!ara.geminiKey(), audio: ara.audioProvider()?.name || null, openai: !!ara.audioProvider(), audioError: ara.lastAudioError || null },
  defaults: { instructions: DEFAULT_INSTRUCTIONS, knowledge: DEFAULT_KNOWLEDGE, skills: DEFAULT_SKILLS, lailaInstructions: DEFAULT_LAILA, loloInstructions: DEFAULT_LOLO },
  agentes: agentesPorCelular(),
});
});
app.put('/api/ara/settings', soloAdmin, wrap(async (req, res) => {
  const st = saveSettings(req.body || {});
  emitir('arasettings', { enabled: st.enabled });
  res.json(st);
}));
app.post('/api/ara/test', soloAdmin, wrap(async (req, res) => res.json(await ara.simulate(req.body?.conversation, { voz: !!req.body?.voz, agente: req.body?.agente }))));
app.post('/api/ara/chat', guard, wrap(async (req, res) => res.json(ara.setChat(propio(req, req.body.session, req.body.jid), req.body.jid, req.body.action))));
app.get('/api/ara/chat', guard, wrap(async (req, res) => res.json(q.getBot.get(propio(req, req.query.session, req.query.jid), req.query.jid) || { paused_until: 0, needs_human: 0 })));
app.get('/api/ara/citas', veTodo, (req, res) => res.json(q.listCitas.all()));
app.patch('/api/ara/citas/:id', soloAdmin, wrap(async (req, res) => {
  const estados = ['pendiente', 'confirmada', 'asistio', 'no_vino', 'cancelada'];
  if (!estados.includes(req.body?.estado)) throw new Error('Estado inválido');
  q.setCitaEstado.run(req.body.estado, req.params.id);
  io.emit('citas', {});
  res.json(q.getCita.get(req.params.id));
}));
app.get('/api/ara/stock', veTodo, (req, res) => {
  const c = stock.getStock();
  res.json({ total: c.autos.length, updatedAt: c.updatedAt, error: c.error, errorAt: c.errorAt, source: c.source, autos: c.autos });
});
app.post('/api/ara/stock/refresh', soloAdmin, wrap(async (req, res) => {
  const c = await stock.refresh(getSettings().stockUrl);
  if (c.error && !c.autos.length) throw new Error(c.error);
  res.json({ total: c.autos.length, updatedAt: c.updatedAt, error: c.error });
}));
app.get('/api/ara/models', soloAdmin, wrap(async (req, res) => {
  let gemini = [], geminiError = null, geminiAuto = null;
  if (ara.geminiKey()) {
    try { gemini = await ara.geminiModels(); geminiAuto = await ara.resolveGemini('gemini-auto'); } catch (e) { geminiError = e.message; }
  }
  res.json({ gemini, geminiAuto, geminiError });
}));
app.post('/api/ara/test-audio', soloAdmin, wrap(async (req, res) => res.json(await ara.testOpenAI())));
app.post('/api/ara/transcribe', guard, wrap(async (req, res) => {
  const row = q.getMsg.get(propio(req, req.body.session, jidDeMsg(req.body.session, req.body.id)), req.body.id);
  if (!row || row.type !== 'audio') throw new Error('Audio no encontrado');
  res.json({ text: await ara.transcribe(req.body.session, row, { strict: true }) });
}));
app.post('/api/ara/contract', soloAdmin, upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Falta el archivo');
  let text = '';
  if (/pdf$/i.test(req.file.mimetype) || /\.pdf$/i.test(req.file.originalname)) {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(req.file.buffer));
    text = (await extractText(pdf, { mergePages: true })).text;
  } else text = req.file.buffer.toString('utf8');
  text = text.replace(/[ \t]+/g, ' ').replace(/_{3,}/g, '____').replace(/\n\s*\n+/g, '\n').replace(/CONTRATO DE CONSIGNACIÓN N°\s*\n?pág\. \d+/g, '').trim();
  if (text.length < 200) throw new Error('No pude leer texto en ese archivo (¿es un PDF escaneado como imagen?)');
  const st = saveSettings({ contract: text.slice(0, 60000), contractName: Buffer.from(req.file.originalname, 'latin1').toString('utf8') });
  res.json({ ok: true, chars: st.contract.length, name: st.contractName });
}));
// Derivar visitas agendadas (solo admin): lista de visitas próximas de un celular de agente y envío al celular elegido
app.get('/api/visitas', veTodo, (req, res) => {
  res.json({ visitas: derivacion.visitasPendientes(String(req.query.session || '')), destinos: q.listSessions.all().map(s => ({ id: s.id, name: s.name, phone: s.phone || '' })) });
});
app.post('/api/visitas/derivar', veTodo, wrap(async (req, res) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Boolean);
  if (!ids.length) return res.status(400).json({ error: 'Elegí al menos una visita' });
  if (!req.body.destino) return res.status(400).json({ error: 'Elegí a qué celular derivarlas' });
  try { res.json(await derivacion.derivarVisitas(ids, String(req.body.destino), req.user?.nombre || 'admin')); }
  catch (e) { res.status(400).json({ error: e.message }); }
}));
app.post('/api/ara/invocar', guard, wrap(async (req, res) => {
  const sid = propio(req, req.body.session, req.body.jid);
  try { res.json(await ara.invocar(sid, req.body.jid, String(req.body.agente || ''))); }
  catch (e) { res.status(400).json({ error: e.message }); }
}));
app.post('/api/ara/retomar', guard, wrap(async (req, res) => {
  const sid = propio(req, req.body.session, req.body.jid);
  try { res.json(await ara.retomar(sid, req.body.jid)); }
  catch (e) { res.status(400).json({ error: e.message }); }
}));
app.post('/api/ara/reset', guard, wrap(async (req, res) => {
  ara.reiniciar(propio(req, req.body.session, req.body.jid), req.body.jid, Math.floor(Date.now() / 1000), 'desde el panel');
  res.json({ ok: true });
}));
app.post('/api/ara/test-ruthina', soloAdmin, wrap(async (req, res) => res.json(await credito.probarRuthina(getSettings()))));
app.post('/api/ara/test-market', soloAdmin, wrap(async (req, res) => {
  const autos = await market.autosMarket(getSettings(), { force: true });
  res.json({ ok: true, total: autos.length });
}));
// El vendedor solo puede tocar chats y fotos de su celular
function chatPropio(req, session, jid) {
  propio(req, session, jid);
  if (!req.user.admin && !q.getChat.get(session, jid)) { const e = new Error('Ese chat no es de tu celular'); e.status = 403; throw e; }
}
async function fotoPropia(req, id, session, jid) {
  if (req.user.admin) return;
  chatPropio(req, session, jid);
  const d = await ruthinaSync.fotosDeCliente(jid);
  if (!(d.fotos || []).some(f => String(f.id) === String(id))) { const e = new Error('Esa foto no es de este cliente'); e.status = 403; throw e; }
}
// Volver a subir a Tutu Market todas las fotos que mandó el cliente en este chat
app.post('/api/ruthina/fotos', guard, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  chatPropio(req, session, jid);
  const fotos = q.listMsgs.all(session, jid, Number.MAX_SAFE_INTEGER, 300).filter(m => !m.from_me && m.type === 'image').slice(0, 15);
  const cuenta = {};
  const motivos = new Set();
  for (const m of fotos) {
    let r;
    try {
      const row = await wa.downloadMedia(session, m.id);
      const buf = fs.readFileSync(path.join(DATA_DIR, 'media', row.media_file));
      r = await ruthinaSync.subirFotoMarket(session, jid, buf, row.media_mime, m.id, { forzar: true });
    } catch (e) { r = 'error'; }
    const k = String(r).split(':')[0];
    cuenta[k] = (cuenta[k] || 0) + 1;
    if (/^(rechazada|error):/.test(String(r))) motivos.add(String(r).split(':').slice(1).join(':').trim());
  }
  const auto = await ruthinaSync.autoEnRuthina(jid);
  res.json({ fotos: fotos.length, cuenta, motivos: [...motivos], auto });
}));
// Autos y fotos del cliente en Tutu Market: ver, borrar y pasar fotos de un auto a otro
app.get('/api/ruthina/autos', guard, wrap(async (req, res) => {
  chatPropio(req, String(req.query.session || ''), String(req.query.jid || ''));
  const d = await ruthinaSync.fotosDeCliente(String(req.query.jid || ''));
  const actual = q.autoActual.get(String(req.query.session || ''), String(req.query.jid || ''));
  res.json({ ...d, actual: actual?.stock_id || null });
}));
app.get('/api/ruthina/foto/:id', guard, wrap(async (req, res) => {
  await fotoPropia(req, req.params.id, String(req.query.session || ''), String(req.query.jid || ''));
  const f = await ruthinaSync.fotoMarket(req.params.id);
  res.set('Content-Type', f.mime).set('Cache-Control', 'private, max-age=300').send(f.buf);
}));
for (const accion of ['borrar', 'asignar']) {
  app.post('/api/ruthina/foto/:id/' + accion, guard, wrap(async (req, res) => {
    await fotoPropia(req, req.params.id, req.body?.session, req.body?.jid);
    res.json(await ruthinaSync.accionFoto(req.params.id, accion, { stock_id: req.body?.stock_id || null }));
  }));
}
// Botón "Cargar auto": la IA lee la charla, carga el auto con sus datos y le pasa las fotos sin asignar
app.post('/api/ruthina/cargar-auto', guard, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  if (!session || !jid) return res.status(400).json({ error: 'Faltan datos' });
  chatPropio(req, session, jid);
  res.json(await ara.ordenarAutosDesdeChat(session, jid));
}));
// ---------- Info lead (ficha del cliente) ----------
const TIPOS_OP = ['contado', 'contado_permuta', 'permuta_financiado', 'financiado_100', 'contado_credito'];
const CAMPOS_LEAD = ['nombre', 'telefono', 'dni', 'dni_garante', 'auto_busca', 'permuta', 'permuta_detalle', 'credito', 'tipo_operacion', 'observaciones'];
function sugerenciaLead(session, jid) {
  // Lo que ya juntó ARA (datos del cliente y consultas de crédito) sirve para precargar la ficha
  const L = q.getLead.get(session, jid) || {};
  const cred = credito.creditos.deChat.all(session, jid);
  const tit = cred.find(c => c.rol !== 'segundo' && c.rol !== 'garante'), gar = cred.find(c => c.rol === 'segundo' || c.rol === 'garante');
  const crTxt = String(L.credito || '').toLowerCase();
  return {
    nombre: L.nombre || q.getChat.get(session, jid)?.name || '',
    telefono: jid.endsWith('@s.whatsapp.net') ? '+' + jid.split('@')[0] : '',
    dni: tit?.documento || '', dni_garante: gar?.documento || '',
    auto_busca: [L.vehiculo_interes, L.presupuesto && 'Presupuesto: ' + L.presupuesto].filter(Boolean).join(' · '),
    permuta: L.usado_entrega ? 'si' : '', permuta_detalle: L.usado_entrega || '',
    credito: /califica \(|^califica/.test(crTxt) ? 'aprobado' : /no califica/.test(crTxt) ? 'no califica' : /consultando/.test(crTxt) ? 'en consulta' : '',
    tipo_operacion: '', observaciones: L.notas || '',
  };
}
app.get('/api/lead-info', guard, wrap(async (req, res) => {
  const session = String(req.query.session || ''), jid = String(req.query.jid || '');
  chatPropio(req, session, jid);
  const row = db.prepare('SELECT * FROM lead_info WHERE session_id = ? AND jid = ?').get(session, jid);
  res.json({ data: row ? JSON.parse(row.data || '{}') : null, updated_at: row?.updated_at || null, updated_by: row?.updated_by || null, sugerido: sugerenciaLead(session, jid) });
}));
app.put('/api/lead-info', guard, wrap(async (req, res) => {
  const { session, jid, data } = req.body || {};
  chatPropio(req, session, jid);
  const d = {};
  for (const k of CAMPOS_LEAD) d[k] = String(data?.[k] ?? '').slice(0, k === 'observaciones' || k === 'auto_busca' ? 6000 : 300).trim();
  if (d.tipo_operacion && !TIPOS_OP.includes(d.tipo_operacion)) d.tipo_operacion = '';
  const quien = req.user.admin ? 'admin' : (q.getSession.get(req.user.sid)?.name || 'vendedor');
  db.prepare(`INSERT INTO lead_info (session_id, jid, data, updated_at, updated_by) VALUES (?,?,?,?,?)
    ON CONFLICT(session_id, jid) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(session, jid, JSON.stringify(d), Math.floor(Date.now() / 1000), quien);
  res.json({ ok: true, data: d });
}));
app.post('/api/lead-info/ia', guard, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  chatPropio(req, session, jid);
  res.json(await ara.infoLeadIA(session, jid));
}));

// Elegir a qué auto van las próximas fotos de este chat
app.post('/api/ruthina/auto-actual', guard, wrap(async (req, res) => {
  const { session, jid, stock_id, auto } = req.body || {};
  if (!session || !jid || !stock_id) return res.status(400).json({ error: 'Faltan datos' });
  chatPropio(req, session, jid);
  q.setAutoChat.run(session, jid, parseInt(stock_id), String(auto || ''), Date.now());
  res.json({ ok: true });
}));
app.get('/api/ara/creditos', veTodo, (req, res) => res.json(credito.creditos.todos.all()));
app.get('/api/ara/leads', veTodo, (req, res) => res.json(q.listLeads.all()));

// ---------- Embudo (columnas de conversaciones) ----------
const COLORES_ETAPA = ['green', 'blue', 'violet', 'amber', 'red', 'gray', 'teal', 'rose'];
const ETAPAS_DEFAULT = [
  { id: 'nuevo', nombre: 'Nuevo', color: 'blue' },
  { id: 'conversando', nombre: 'En conversación', color: 'teal' },
  { id: 'visita', nombre: 'Visita agendada', color: 'violet' },
  { id: 'ganado', nombre: 'Lead ganado', color: 'green' },
  { id: 'perdido', nombre: 'Lead perdido', color: 'red' },
];
const getEtapas = () => { try { const v = JSON.parse(q.getSetting.get('etapas')?.value || 'null'); return Array.isArray(v) && v.length ? v : ETAPAS_DEFAULT; } catch { return ETAPAS_DEFAULT; } };
app.get('/api/etapas', guard, (req, res) => res.json({ etapas: getEtapas(), colores: COLORES_ETAPA, auto: embudo.activo() }));
// Embudo automático: la IA acomoda cada chat con mensajes nuevos en su columna
app.put('/api/etapas/auto', soloAdmin, wrap(async (req, res) => { embudo.setActivo(!!req.body?.auto); io.emit('etapasauto', { auto: embudo.activo() }); res.json({ auto: embudo.activo() }); }));
app.post('/api/chat-etapa/auto', guard, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  chatPropio(req, session, jid);
  const r = await embudo.acomodar(session, jid, { forzar: true });
  res.json({ ok: true, etapa: r?.etapa || null, motivo: r?.motivo || '' });
}));
// Editar columnas (solo admin). Si se borra una columna, sus chats pasan a "moverA" o quedan sin columna.
app.put('/api/etapas', soloAdmin, wrap(async (req, res) => {
  const lista = Array.isArray(req.body?.etapas) ? req.body.etapas : [];
  const vistos = new Set(), etapas = [];
  for (const e of lista.slice(0, 20)) {
    const nombre = String(e?.nombre || '').trim().slice(0, 40);
    if (!nombre) continue;
    let id = String(e.id || '').trim() || nombre.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'col';
    while (vistos.has(id)) id += '-2';
    vistos.add(id);
    etapas.push({ id, nombre, color: COLORES_ETAPA.includes(e.color) ? e.color : 'gray' });
  }
  if (!etapas.length) throw new Error('Tiene que quedar al menos una columna');
  for (const viejo of getEtapas()) if (!vistos.has(viejo.id)) {
    const destino = req.body?.moverA?.[viejo.id];
    if (destino && vistos.has(destino)) q.moverEtapa.run(destino, viejo.id); else q.borrarEtapaDe.run(viejo.id);
  }
  q.setSetting.run('etapas', JSON.stringify(etapas));
  io.emit('etapas', { etapas });
  res.json({ etapas });
}));
app.post('/api/chat-etapa', guard, wrap(async (req, res) => {
  const { session, jid, etapa } = req.body || {};
  chatPropio(req, session, jid);
  if (!q.getChat.get(session, jid)) throw new Error('No existe ese chat');
  if (etapa && !getEtapas().some(e => e.id === etapa)) throw new Error('Esa columna no existe');
  const quien = req.user.admin ? 'admin' : (q.getSession.get(req.user.sid)?.name || 'vendedor');
  const t = Math.floor(Date.now() / 1000);
  if (etapa) q.setEtapa.run(session, jid, etapa, t, quien); else q.delEtapa.run(session, jid);
  emitir('etapa', { session_id: session, jid, etapa: etapa || null, etapa_at: t });
  if (etapa) { const tp = embudo.tipoDeChat(session, jid); if (tp === 'ganado' || tp === 'perdido') ruthinaSync.marcarListo(session, jid, tp === 'ganado' ? 'Ganado (a mano)' : 'Perdido (a mano)').catch(() => {}); }
  res.json({ ok: true, etapa: etapa || null });
}));

// ---------- Orígenes de lead (de dónde vino cada conversación) ----------
app.get('/api/origenes', guard, (req, res) => res.json({ origenes: origenes.getOrigenes(), colores: origenes.COLORES }));
app.put('/api/origenes', soloAdmin, wrap(async (req, res) => {
  const lista = origenes.saveOrigenes(req.body?.origenes);
  io.emit('origenes', { origenes: lista });
  res.json({ origenes: lista });
}));
app.post('/api/chat-origen', guard, wrap(async (req, res) => {
  const { session, jid, origen, detalle } = req.body || {};
  chatPropio(req, session, jid);
  if (!q.getChat.get(session, jid)) throw new Error('No existe ese chat');
  const quien = req.user.admin ? 'admin' : (q.getSession.get(req.user.sid)?.name || 'vendedor');
  res.json(origenes.asignar(session, jid, origen || null, { detalle: detalle ? String(detalle).trim() : null, auto: false, quien }));
}));

// ---------- Tareas y calendario (cada usuario ve las suyas; el admin, todas) ----------
const reFecha = /^\d{4}-\d{2}-\d{2}$/;
app.get('/api/tareas', guard, (req, res) => {
  const desde = reFecha.test(req.query.desde) ? req.query.desde : '0000-01-01', hasta = reFecha.test(req.query.hasta) ? req.query.hasta : '9999-12-31';
  // Visitas agendadas por los agentes (citas): todos los usuarios ven todas (el estado lo cambia solo el admin)
  const visitas = db.prepare(`SELECT c.id, c.session_id, c.jid, c.nombre, c.telefono, c.fecha, c.hora, c.motivo, c.vehiculo, c.notas, c.estado, s.name AS session_name
    FROM citas c LEFT JOIN sessions s ON s.id = c.session_id
    WHERE c.fecha BETWEEN @desde AND @hasta AND COALESCE(c.estado,'pendiente') <> 'cancelada'
    ORDER BY c.fecha, c.hora`).all({ desde, hasta })
    .map(c => ({ ...c, agente: (() => { try { return nombreAgente(c.session_id); } catch { return ''; } })() }));
  res.json({ ...tareas.listar(req.user, desde, hasta), visitas, telefono: tareas.telPorDefecto(req.user), yo: tareas.creadorDe(req.user) });
});
app.post('/api/tareas', guard, wrap(async (req, res) => {
  const b = req.body || {};
  if (b.session_id && b.jid) chatPropio(req, b.session_id, b.jid);
  res.json(tareas.crear(req.user, b));
}));
app.patch('/api/tareas/:id', guard, wrap(async (req, res) => {
  const b = req.body || {};
  if (b.session_id && b.jid) chatPropio(req, b.session_id, b.jid);
  res.json(tareas.editar(req.user, req.params.id, b));
}));
app.delete('/api/tareas/:id', guard, wrap(async (req, res) => res.json(tareas.borrar(req.user, req.params.id))));

// ---------- Derivación de consultas (bandeja compartida + repartidor por turno) ----------
const quienEs = (req) => req.user.nombre ? req.user.nombre : req.user.admin ? 'admin' : (q.getSession.get(req.user.sid)?.name || 'vendedor');
app.get('/api/derivacion', soloAdmin, (req, res) => res.json(derivacion.estado()));
app.put('/api/derivacion', soloAdmin, wrap(async (req, res) => { derivacion.saveConfig(req.body || {}); res.json(derivacion.estado()); }));
app.get('/api/derivacion/activas', veTodo, (req, res) => res.json(derivacion.activas(Math.min(+req.query.horas || 48, 720))));
// Lo que necesita cualquier usuario: a quién se le puede derivar y si él mismo está recibiendo consultas
app.get('/api/derivacion/opciones', guard, (req, res) => {
  const c = derivacion.getConfig(), yo = req.user.admin ? null : c.vendedores.find(v => v.sid === req.user.sid);
  res.json({ enabled: c.enabled, slaMin: c.slaMin, vendedores: derivacion.opciones(), yo: yo ? { disponible: yo.disponible, ahora: derivacion.disponibleAhora(yo, c) } : null });
});
app.post('/api/derivacion/disponible', guard, wrap(async (req, res) => {
  if (req.user.admin) throw new Error('El administrador cambia la disponibilidad desde Derivación');
  derivacion.setDisponible(req.user.sid, !!req.body?.disponible);
  res.json({ ok: true, disponible: !!req.body?.disponible });
}));
app.post('/api/derivar', guard, wrap(async (req, res) => {
  const { session, jid, vendedor, motivo } = req.body || {};
  chatPropio(req, session, jid);
  if (!q.getChat.get(session, jid)) throw new Error('No existe ese chat');
  res.json(await derivacion.derivar(session, jid, { vendedor: vendedor || null, motivo: String(motivo || '').trim() || 'Derivada desde el panel por ' + quienEs(req), por: 'manual', quien: quienEs(req) }));
}));
app.post('/api/derivar/quitar', guard, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  propio(req, session);          // el admin o el dueño del celular del chat (el vendedor derivado no se la puede sacar)
  res.json(derivacion.quitar(session, jid, quienEs(req)));
}));
// "Ya derivado por fuera": no se reparte ni se avisa más nada de este chat (se saca con "Quitar derivación")
app.post('/api/derivar/externo', guard, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  chatPropio(req, session, jid);
  if (!q.getChat.get(session, jid)) throw new Error('No existe ese chat');
  res.json(derivacion.marcarExterno(session, jid, quienEs(req)));
}));
// El vendedor ya habló con el cliente por otro lado (llamada, su celular): frena la reasignación
app.post('/api/derivar/atendida', guard, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  chatPropio(req, session, jid);
  res.json({ ok: derivacion.marcarRespuesta(session, jid) });
}));

// ---------- Redes sociales: Instagram y Facebook (API oficial de Meta) ----------
const baseUrl = (req) => (process.env.PUBLIC_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`).replace(/\/$/, '');
app.get('/api/meta', soloAdmin, (req, res) => res.json(social.estado(baseUrl(req))));
// El admin toca "Conectar Instagram / Facebook": lo mandamos al login oficial de Facebook
app.get('/api/meta/conectar', soloAdmin, wrap(async (req, res) => res.redirect(social.urlConectar(baseUrl(req)))));
app.get('/api/meta/callback', wrap(async (req, res) => {
  if (req.query.error) return res.redirect('/#redes=' + encodeURIComponent('cancelado: ' + (req.query.error_description || req.query.error)));
  try {
    const hechas = await social.callback({ code: String(req.query.code || ''), state: String(req.query.state || ''), base: baseUrl(req) });
    res.redirect('/#redes=' + encodeURIComponent('ok:' + hechas.length));
  } catch (e) { res.redirect('/#redes=' + encodeURIComponent('error: ' + e.message)); }
}));
// Webhook: Meta verifica con un GET y después manda cada DM / comentario por POST
app.get('/webhooks/meta', (req, res) => { const c = social.verificarWebhook(req.query); c !== null ? res.status(200).send(c) : res.sendStatus(403); });
app.post('/webhooks/meta', (req, res) => {
  if (!social.firmaValida(req.rawBody, req.get('x-hub-signature-256'))) { console.warn('📱 Redes: llegó un aviso sin firma válida (se ignora)'); return res.sendStatus(403); }
  res.sendStatus(200);                                   // responder ya (Meta corta a los 20 s) y procesar después
  social.procesar(req.body).catch(e => console.error('📱 Redes webhook:', e.message));
});
app.get('/api/meta/pub/:f', (req, res) => { const p = social.archivoPublico(req.params.f); p ? res.sendFile(p) : res.sendStatus(404); });
app.post('/api/meta/privado', guard, wrap(async (req, res) => {
  const { session, jid, text } = req.body || {};
  chatPropio(req, session, jid);
  if (!String(text || '').trim()) throw new Error('Escribí el mensaje');
  res.json(await social.responderPrivado(session, jid, String(text).trim()));
}));

// ---------- Link de la conversación (solo lectura, para el vendedor / Kommo) ----------
// ---------- Avisos de otras apps de Abel (por ejemplo Consulta Créditos: "Bancor pide el captcha en la PC robot") ----------
// POST /api/externo/aviso con el encabezado x-aviso-key = variable AVISO_KEY · cuerpo { texto, numeros?, pdf? (base64), archivo? (nombre) }
// Sale desde el celular que manda los avisos del Vigilante; si no se pasan números, va al destino del Vigilante.
app.post('/api/externo/aviso', wrap(async (req, res) => {
  const clave = String(process.env.AVISO_KEY || '').trim();
  const dada = String(req.headers['x-aviso-key'] || '');
  if (!clave) return res.status(503).json({ error: 'Falta la variable AVISO_KEY en el CRM' });
  if (dada.length !== clave.length || !crypto.timingSafeEqual(Buffer.from(dada), Buffer.from(clave))) return res.status(401).json({ error: 'Clave de aviso incorrecta' });
  const texto = String(req.body?.texto || '').trim().slice(0, 1500);
  if (!texto) return res.status(400).json({ error: 'Falta el texto' });
  const numeros = String(req.body?.numeros || vigilante.getConfig().destino || '').split(/[,\s]+/).map(n => n.replace(/\D/g, '')).filter(n => n.length >= 10);
  if (!numeros.length) return res.status(400).json({ error: 'No hay número de destino (pasalo en "numeros" o configuralo en el Vigilante)' });
  let adjunto = null;
  if (req.body?.pdf) {
    const buf = Buffer.from(String(req.body.pdf), 'base64');
    if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return res.status(400).json({ error: 'El archivo no es un PDF' });
    adjunto = { buf, mime: 'application/pdf', nombre: String(req.body.archivo || 'Archivo.pdf').replace(/[\\/:*?"<>|\r\n]/g, '').slice(0, 120) || 'Archivo.pdf' };
  }
  res.json(await enviarA(numeros, texto, adjunto));
}));

app.get('/c/:token', (req, res) => { const h = conversacion.pagina(req.params.token); if (!h) return res.status(404).send('Este link venció o no existe.'); res.set('X-Robots-Tag', 'noindex').type('html').send(h); });
app.get('/c/:token/m/:id', (req, res) => { const m = conversacion.mediaDe(req.params.token, req.params.id); if (!m) return res.sendStatus(404); tipoSeguro(res, m.mime, 'image/jpeg').sendFile(m.path); });

// ---------- Kommo: ARA y Laila como bot externo (Salesbot de ClikData) ----------
// El Salesbot manda form-urlencoded; contestamos 200 al toque y la respuesta va después por return_url
app.post('/kommo/bot/:linea/:secreto', express.urlencoded({ extended: true, limit: '1mb' }), (req, res) => {
  const linea = String(req.params.linea || '').toLowerCase();
  if (!['ara', 'laila', 'lolo'].includes(linea) || !kommoBot.secretoOk(req.params.secreto)) return res.sendStatus(404);
  res.sendStatus(200);
  kommoBot.recibir(linea, req.body || {}).catch(e => console.error('🤝 Kommo bot:', e.message));
});
app.get('/api/kommo/bot', soloAdmin, (req, res) => res.json(kommoBot.estado()));
app.put('/api/kommo/bot', soloAdmin, wrap(async (req, res) => { kommoBot.saveConfig(req.body || {}); res.json(kommoBot.estado()); }));

// Papeles por WhatsApp (papeles.js): el panel viene a buscar el mensaje con un código de un solo uso
const papeles = crearPapeles({ wa, sesionEmisora: vigilante.sesionEmisora, panel: process.env.PANEL_URL });
app.get('/api/externo/papel/:codigo', (req, res) => { const m = papeles.entregar(req.params.codigo); res.set('cache-control', 'no-store'); m ? res.json(m) : res.status(404).json({ error: 'Código vencido' }); });

// ---------- Kommo: aviso de derivación (ClikData) ----------
app.get('/api/kommo', soloAdmin, (req, res) => res.json(kommo.estado()));
// Mandar el aviso a mano desde un chat (por si el bot no lo mandó)
app.post('/api/kommo/avisar', soloAdmin, wrap(async (req, res) => {
  const { session, jid } = req.body || {};
  if (!q.getChat.get(session, jid)) throw new Error('No existe ese chat');
  res.json(await kommo.avisarDerivacion(session, jid, { motivo: 'Derivado a mano desde el ARM' }));
}));

// ---------- Recontacto (cuando el cliente deja de contestarle a ARA/Laila) ----------
app.get('/api/recontacto', soloAdmin, (req, res) => res.json(recontacto.estado()));
app.put('/api/recontacto', soloAdmin, wrap(async (req, res) => { recontacto.saveConfig(req.body || {}); res.json(recontacto.estado()); }));
app.post('/api/recontacto/media', soloAdmin, upload.single('file'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Elegí una imagen');
  res.json(await recontacto.agregarMedia(String(req.body?.tipo || 'imagen'), req.file.buffer, req.file.mimetype, req.file.originalname));
}));
app.delete('/api/recontacto/media/:id', soloAdmin, (req, res) => res.json({ ok: recontacto.borrarMedia(+req.params.id) }));
app.get('/api/recontacto/media/:id', soloAdmin, (req, res) => {
  const m = recontacto.archivoMedia(+req.params.id);
  if (!m) return res.sendStatus(404);
  tipoSeguro(res, m.mime, 'image/jpeg').sendFile(m.path);
});
app.post('/api/recontacto/prueba/reiniciar', soloAdmin, wrap(async (req, res) => res.json({ ok: true, borrados: recontacto.reiniciarPrueba() })));
app.post('/api/recontacto/probar', soloAdmin, wrap(async (req, res) => { await recontacto.revisar(); res.json({ ok: true }); }));

// ---------- Vigilante (avisa clientes sin respuesta) ----------
app.get('/api/vigilante', soloAdmin, (req, res) => {
  const c = vigilante.getConfig(), em = vigilante.sesionEmisora(c);
  res.json({ ...c, emisora: em ? { id: em.id, name: em.name, phone: em.phone, status: em.status } : null, enHorario: vigilante.enHorario(c) });
});
app.put('/api/vigilante', soloAdmin, wrap(async (req, res) => res.json(vigilante.saveConfig(req.body || {}))));
app.get('/api/vigilante/esperando', veTodo, (req, res) => res.json(vigilante.esperando().map(({ last_text, ...r }) => ({ ...r, last_text: String(last_text || '').slice(0, 140) }))));
app.post('/api/vigilante/probar', soloAdmin, wrap(async (req, res) => res.json(await vigilante.probar())));
app.get('/api/vigilante/celulares', soloAdmin, (req, res) => res.json(vigilante.ultimaRevisionCelulares() || {}));
app.post('/api/vigilante/celulares', soloAdmin, wrap(async (req, res) => res.json(await vigilante.revisarCelulares({ forzar: true }) || {})));
app.post('/api/vigilante/revisar', soloAdmin, wrap(async (req, res) => res.json(await vigilante.revisar({ forzar: true }) || { enviados: 0 })));

app.get('/health', (req, res) => res.json({ ok: true }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Tiempo real ----------
// Cada conexión entra a una sala: "admin" (ve todo) o "s:<celular>" (el vendedor solo recibe lo de su celular)
io.use(async (socket, next) => {
  let u = null; try { u = (await identificar(socket.handshake.headers.cookie)).user; } catch {}
  if (!u) return next(new Error('No autorizado'));
  if (u.mail) socket.join('m:' + u.mail);
  socket.join(u.admin ? 'admin' : 's:' + u.sid);
  const dev = cookiesDe(socket.handshake.headers.cookie).crm_dev;
  socket.data.user = { ...u, dev: /^[a-f0-9]{32}$/.test(dev || '') ? dev : null };
  next();
});
const sidDe = (ev, d) => d?.sessionId || d?.session_id || d?.message?.session_id || d?.chat?.session_id || ((ev === 'session' || ev === 'removed') ? d?.id : null);
const jidEv = (d) => d?.jid || d?.message?.jid || d?.chat?.jid || null;
// Celulares protegidos: lo que tenga datos de clientes solo va a quien lo desbloqueó (sala "p:<celular>")
io.on('connection', (socket) => {
  socket.on('privado', (sid) => { if (typeof sid === 'string' && privado.desbloqueado(socket.data.user, sid)) socket.join('p:' + sid); });
});
const emitir = (ev, d) => {
  const sid = sidDe(ev, d);
  if (sid && privado.esPrivado(sid) && !['session', 'removed', 'sordo'].includes(ev)) {
    for (const s of io.sockets.adapter.rooms.get('p:' + sid) || []) {   // se revisa que el desbloqueo siga vigente
      const so = io.sockets.sockets.get(s);
      if (so && privado.desbloqueado(so.data.user, sid)) so.emit(ev, d); else so?.leave('p:' + sid);
    }
    return;
  }
  // Datos de la derivación para el panel (el vendedor derivado NO recibe el chat: solo el resumen por WhatsApp)
  const jid = sid && jidEv(d), asig = jid ? derivacion.responsableDe(sid, jid) : null;
  if (asig && d?.chat && ev === 'message') Object.assign(d.chat, { vendedor: asig.vendedor, asignado_at: asig.asignado_at, respondido_at: asig.respondido_at, externo: asig.externo || 0, vendedor_nombre: asig.vendedor ? q.getSession.get(asig.vendedor)?.name : null });
  if (sid) io.to('admin').to('s:' + sid).emit(ev, d);
  else if (ev === 'citas' || ev === 'arasettings') io.emit(ev, d);   // avisos sin datos de clientes
  else io.to('admin').emit(ev, d);
};
for (const ev of ['session', 'message', 'media', 'status', 'refresh', 'removed', 'msgupdate', 'chatread', 'sordo']) {
  wa.on(ev, (data) => emitir(ev, data));
}
for (const ev of ['bot', 'cita', 'citas', 'lead', 'actions', 'araerror', 'credito', 'recordatorio', 'tutumatch', 'reinicio']) {
  ara.on(ev, (data) => emitir(ev, data));
}
ruthinaSync.eventos.on('fotomarket', (d) => emitir('fotomarket', d));
origenes.eventos.on('origen', (d) => emitir('origen', d));
embudo.eventos.on('etapa', (d) => emitir('etapa', d));
// Si el lead pasa a Ganado o Perdido en el embudo (a mano o por la IA), recién ahí va a Ruthina
embudo.eventos.on('etapa', (d) => { try { const t = embudo.tipoDeChat(d.session_id, d.jid); if (t === 'ganado' || t === 'perdido') ruthinaSync.marcarListo(d.session_id, d.jid, t === 'ganado' ? 'Ganado' : 'Perdido').catch(() => {}); } catch {} });
// Cambio de responsable: le llega al admin y al celular del chat (no a los vendedores: ellos solo reciben el resumen)
derivacion.eventos.on('asignacion', (d) => {
  const r = io.to('admin').to('s:' + d.session_id);
  const chat = q.getChat.get(d.session_id, d.jid);
  if (chat) d = { ...d, chat: { ...chat, session_name: q.getSession.get(d.session_id)?.name, vendedor: d.vendedor, vendedor_nombre: d.vendedor ? q.getSession.get(d.vendedor)?.name : null, asignado_at: d.asignado_at, respondido_at: d.respondido_at, externo: d.externo || 0 } };
  r.emit('asignacion', d);
});
derivacion.eventos.on('config', () => io.emit('derivacion', {}));

// ---------- Alerta si se cae un celular donde viven los agentes (ARA / Laila) ----------
// Si el celular queda desvinculado, "sordo", más de 10 min sin conectar o 15 min seguidos con la vinculación dañada,
// le llega un WhatsApp al admin (desde otro celular que esté conectado). Una alerta cada 30 min por celular.
const caidas = new Map();     // sid -> { desde, avisado }
function esCelularDeAgente(sid) {
  if (kommoBot.activo(sid) && kommoBot.getConfig().modo === 'kommo') return false;   // solo Kommo: que se caiga el WhatsApp Web no frena a los agentes
  try { const st = getSettings(); if (!st.enabled) return false; if (agenteDe(sid) !== 'ara') return true; return !st.sessions?.length || st.sessions.includes(sid); } catch { return false; }
}
async function alertarCaida(s, motivo) {
  const reg = caidas.get(s.id) || {};
  if (reg.avisado && Date.now() - reg.avisado < 30 * 60 * 1000) return;
  caidas.set(s.id, { ...reg, avisado: Date.now() });
  const destino = derivacion.getConfig().avisarAdminTel || '3704415138';
  const emisora = wa.list().find(x => x.status === 'open' && x.id !== s.id && !x.red);
  if (!emisora) return console.error(`🚨 ${s.name} se cayó y no hay otro celular conectado para avisar`);
  const texto = `🚨 *SE CAYÓ ${String(s.name || '').toUpperCase()}* (${kommoBot.activo(s.id) ? `${nombreAgente(s.id)} sigue por Kommo, solo texto` : `${nombreAgente(s.id)} no puede contestar`})\n${motivo}\n\n👉 Entrá a Celulares en el ARM y tocá *Volver a vincular*:\n${(process.env.PUBLIC_URL || 'https://arm-byabefer-production.up.railway.app').replace(/\/$/, '')}`;
  try { let jid = destino + '@s.whatsapp.net'; try { jid = await wa.checkNumber(emisora.id, destino); } catch {} await wa.sendText(emisora.id, jid, texto, { byBot: true }); console.log(`🚨 Alerta enviada: se cayó ${s.name}`); }
  catch (e) { console.error('🚨 No pude mandar la alerta:', e.message); }
}
setInterval(() => {
  for (const s of wa.list()) {
    if (s.red || !esCelularDeAgente(s.id)) continue;
    const reg = caidas.get(s.id) || {};
    const mal = s.status === 'logged_out' ? 'WhatsApp desvinculó el celular: hay que escanear el QR de nuevo.'
      : s.status !== 'open' ? (Date.now() - (reg.desde || Date.now()) > 10 * 60 * 1000 ? `Hace más de 10 minutos que no conecta (${s.ultimoCorte?.motivo || s.status}).` : null)
      : s.sordo ? 'Figura conectado pero no le llegan los mensajes.'
      : s.danada ? (Date.now() - (reg.danadaDesde || Date.now()) > 15 * 60 * 1000 ? `Le llegan mensajes que no puede leer (${s.noDescifrados} en la última hora, contra ${s.legibles} que sí): la vinculación se dañó.` : null) : null;
    if (s.status !== 'open' && !reg.desde) caidas.set(s.id, { ...reg, desde: Date.now() });
    if (s.status === 'open' && s.danada && !reg.danadaDesde) caidas.set(s.id, { ...reg, danadaDesde: Date.now() });
    if (s.status === 'open' && !s.sordo && !s.danada) { if (reg.desde || reg.avisado || reg.danadaDesde) caidas.delete(s.id); continue; }
    if (mal) alertarCaida(s, mal);
  }
}, 60 * 1000);
// Una persona le contestó a un cliente derivado: la consulta quedó atendida (frena la reasignación)
wa.on('message', ({ message }) => { if (message?.from_me && !message.by_bot) derivacion.marcarRespuesta(message.session_id, message.jid); });
// Origen automático: anuncio de Facebook/Instagram o palabras clave en los primeros mensajes del cliente
const alBot = (data) => {
  if (data.message && !data.message.from_me) origenes.detectar(data.message);
  try { ara.onMessage(data); } catch (e) { console.error('ARA onMessage', e); }
};
// Papeles de los autos que mandan los teléfonos autorizados al celular de los avisos: los atiende la web de documentación, no los bots
wa.on('message', (data) => { const p = papeles.atiende(data.message); if (p) p.then(si => { if (!si) alBot(data); }).catch(e => console.error('📄 Papeles:', e.message)); else alBot(data); });

server.listen(PORT, () => {
  console.log(`CRM WhatsApp en http://localhost:${PORT}  (datos en ${DATA_DIR})`);
  console.log(`🤖 Claves de IA: Claude ${process.env.ANTHROPIC_API_KEY ? '✓' : '✗'} · Gemini ${ara.geminiKey() ? '✓' : '✗'}`);
  const audio = ara.audioProvider();
  console.log(audio ? `🎧 Audios: ARA escucha con ${audio.name} (${audio.model})` : '🎧 Audios: falta GROQ_API_KEY, ARA no puede escuchar audios');
  const st = getSettings();
  console.log(ara.geminiKey() ? `🗣️ Voz: si el cliente manda audio, ARA responde con audio (voz ${st.voiceName})${st.voiceReplies ? '' : ' [apagado]'}` : '🗣️ Voz: falta GEMINI_API_KEY para responder con audio');
  console.log(`🧠 ARA responde con: ${/^gemini/.test(st.model) ? 'Gemini (' + st.model + ')' : 'Claude (' + st.model + ')'}`);
  if (!process.env.PANEL_PASSWORD) console.warn('⚠️  Falta PANEL_PASSWORD: no se puede entrar con contraseña, solo con el mail');
  social.startSocial();
  origenes.completarOrigenes();
  wa.startAll();
  startStockSync();
  ara.startCreditPoller();
  ara.startReminders();
  ara.startFollowups();
  vigilante.startVigilante();
  tareas.startTareas();
  derivacion.startDerivacion();
  recontacto.startRecontacto(ara);
  kommoBot.startKommoBot();
  informe.startInforme();
  limpieza.startLimpieza();
  aprobaciones.startAprobaciones();   // cierres de venta: aviso a Abel/Adrián y 'ok' de Adrián   // borra fotos/audios de los chats con más de 30 días
  setTimeout(() => kommo.pasarVisitasLolo().catch(e => console.warn('📨 Kommo visitas Lolo:', e.message)), 60e3);   // informe diario a Adrián a las 23
  embudo.start({ getEtapas });
  { const c = credito.ruthinaConfig(getSettings()); console.log(c.listo ? `💳 Crédito: ARA califica clientes con Ruthina (${c.url})` : `💳 Crédito: ${c.key ? 'apagado en el panel' : 'falta RUTHINA_BOT_KEY'} — ARA no califica`); }
});
