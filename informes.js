// SECCIÓN INFORMES (15/12/2026)
// Números del ARM para cualquier rango de fechas: leads que entraron (primer mensaje), atendidos por cada bot,
// calificados, derivados, visitas agendadas, perdidos y ganados; serie por día (histórico), por celular y la
// lista de leads con su estado. Además se le puede preguntar a la IA en lenguaje natural sobre esos datos.
// Los celulares protegidos (ej: Adrián) no entran nunca en los informes.
import db, { q } from './db.js';
import { agenteDe, NOMBRES } from './agentes.js';
import { getSettings } from './ara.js';
import { esPrivado } from './privado.js';
import { tipoDeChat, nombreEtapa } from './embudo.js';

const DIA = 86400;
// Córdoba es UTC-3 todo el año
const inicioDe = (iso) => Math.floor(Date.parse(iso + 'T00:00:00-03:00') / 1000);
const isoDe = (ts) => new Date((ts - 3 * 3600) * 1000).toISOString().slice(0, 10);
export const hoyISO = () => isoDe(Math.floor(Date.now() / 1000));
const sumarDias = (iso, n) => isoDe(inicioDe(iso) + n * DIA + 3600);
const enRango = (t, a, b) => t != null && ((t >= a && t < b) || (t >= a * 1000 && t < b * 1000));   // segundos o milisegundos

function agenteDeSesion(sid) {
  const s = getSettings();
  const ag = agenteDe(sid);
  if (ag === 'ara' && !(s.sessions?.length && s.sessions.includes(sid))) return '';   // ARA solo en sus celulares
  return ag;
}

export function rango(desdeIso, hastaIso, { sid = '' } = {}) {
  const hoy = hoyISO();
  desdeIso = /^\d{4}-\d{2}-\d{2}$/.test(desdeIso || '') ? desdeIso : hoy;
  hastaIso = /^\d{4}-\d{2}-\d{2}$/.test(hastaIso || '') ? hastaIso : desdeIso;
  if (hastaIso < desdeIso) [desdeIso, hastaIso] = [hastaIso, desdeIso];
  const a = inicioDe(desdeIso), b = inicioDe(hastaIso) + DIA;

  const sesiones = q.listSessions.all().filter(x => !esPrivado(x.id) && (!sid || x.id === sid));
  const sids = new Set(sesiones.map(x => x.id));
  const nombreSes = Object.fromEntries(sesiones.map(x => [x.id, x.name]));

  // Leads nuevos: chats de clientes (no grupos) cuyo PRIMER mensaje cae en el rango
  const nuevos = db.prepare(`SELECT session_id, jid, MIN(ts) AS primero FROM messages
    WHERE jid NOT LIKE '%@g.us' AND jid NOT LIKE '%broadcast%' AND jid NOT LIKE '%newsletter%'
    GROUP BY session_id, jid HAVING primero >= ? AND primero < ?`).all(a, b).filter(r => sids.has(r.session_id));
  const clave = (r) => r.session_id + '|' + r.jid;

  // Atendidos por un bot en el rango
  const atendidos = db.prepare(`SELECT DISTINCT session_id, jid FROM messages WHERE by_bot = 1 AND ts >= ? AND ts < ?
    AND jid NOT LIKE '%@g.us'`).all(a, b).filter(r => sids.has(r.session_id));
  const setAt = new Set(atendidos.map(clave));

  // Crédito
  let creditos = [];
  try { creditos = db.prepare('SELECT session_id, jid, resultado, created_at, updated_at FROM creditos').all().filter(r => sids.has(r.session_id) && enRango(r.updated_at || r.created_at, a, b)); } catch {}
  const califica = new Set(creditos.filter(r => r.resultado === 'califica').map(clave));
  const noCalifica = new Set(creditos.filter(r => r.resultado === 'no_califica').map(clave));

  // Derivados a un vendedor
  let deriv = [];
  try { deriv = db.prepare('SELECT session_id, jid, vendedor, asignado_at FROM asignaciones').all().filter(r => sids.has(r.session_id) && enRango(r.asignado_at, a, b)); } catch {}
  const setDeriv = new Set(deriv.map(clave));

  // Visitas agendadas en el rango (por fecha en que se agendaron) y visitas que caen en el rango
  const citas = db.prepare(`SELECT * FROM citas WHERE COALESCE(estado,'pendiente') <> 'cancelada'`).all().filter(r => sids.has(r.session_id));
  const citasAgendadas = citas.filter(r => enRango(r.created_at, a, b));
  const citasDelRango = citas.filter(r => r.fecha >= desdeIso && r.fecha <= hastaIso);
  const setCita = new Set(citasAgendadas.map(clave));

  // Perdidos / ganados (columna del embudo actualizada en el rango)
  let movs = [];
  try { movs = db.prepare('SELECT session_id, jid, updated_at FROM chat_etapa').all().filter(r => sids.has(r.session_id) && enRango(r.updated_at, a, b)); } catch {}
  const perdidos = new Set(), ganados = new Set();
  for (const r of movs) { const t = tipoDeChat(r.session_id, r.jid); if (t === 'perdido') perdidos.add(clave(r)); else if (t === 'ganado') ganados.add(clave(r)); }

  const potables = new Set([...califica, ...setDeriv, ...setCita]);

  // Serie por día
  const dias = [];
  for (let d = desdeIso, n = 0; d <= hastaIso && n < 400; d = sumarDias(d, 1), n++) dias.push(d);
  const porDia = Object.fromEntries(dias.map(d => [d, { fecha: d, nuevos: 0, atendidos: 0, calificados: 0, derivados: 0, visitas: 0, perdidos: 0 }]));
  for (const r of nuevos) porDia[isoDe(r.primero)] && porDia[isoDe(r.primero)].nuevos++;
  for (const r of db.prepare(`SELECT session_id, jid, MIN(ts) AS t FROM messages WHERE by_bot = 1 AND ts >= ? AND ts < ? GROUP BY session_id, jid, (ts - ${3 * 3600}) / ${DIA}`).all(a, b))
    if (sids.has(r.session_id) && porDia[isoDe(r.t)]) porDia[isoDe(r.t)].atendidos++;
  const tsDe = (t) => (t > 1e11 ? Math.floor(t / 1000) : t);
  for (const r of creditos) if (r.resultado === 'califica') { const d = isoDe(tsDe(r.updated_at || r.created_at)); if (porDia[d]) porDia[d].calificados++; }
  for (const r of deriv) { const d = isoDe(tsDe(r.asignado_at)); if (porDia[d]) porDia[d].derivados++; }
  for (const r of citasAgendadas) { const d = isoDe(tsDe(r.created_at)); if (porDia[d]) porDia[d].visitas++; }
  for (const r of movs) if (perdidos.has(clave(r))) { const d = isoDe(tsDe(r.updated_at)); if (porDia[d]) porDia[d].perdidos++; }

  // Por celular / bot
  const porCelular = sesiones.map(x => {
    const de = (set) => [...set].filter(k => k.startsWith(x.id + '|')).length;
    return { id: x.id, nombre: x.name, agente: NOMBRES[agenteDeSesion(x.id)] || '',
      nuevos: nuevos.filter(r => r.session_id === x.id).length, atendidos: de(setAt), calificados: de(califica), derivados: de(setDeriv), visitas: de(setCita), perdidos: de(perdidos) };
  }).filter(c => c.nuevos || c.atendidos || c.visitas || c.derivados);

  // Lista de leads nuevos del rango con su estado
  const leads = nuevos.sort((x, y) => y.primero - x.primero).slice(0, 1500).map(r => {
    const k = clave(r);
    const chat = q.getChat.get(r.session_id, r.jid);
    const lead = q.getLead.get(r.session_id, r.jid);
    const cita = citas.filter(c => c.session_id === r.session_id && c.jid === r.jid).sort((x, y) => (y.fecha + y.hora).localeCompare(x.fecha + x.hora))[0];
    return {
      session_id: r.session_id, jid: r.jid, celular: nombreSes[r.session_id] || '', agente: NOMBRES[agenteDeSesion(r.session_id)] || '',
      primero: r.primero, nombre: lead?.nombre || chat?.name || '', telefono: /@s\.whatsapp\.net$/.test(r.jid) ? r.jid.split('@')[0] : '',
      etapa: nombreEtapa(r.session_id, r.jid), atendidoBot: setAt.has(k), califica: califica.has(k) ? 'sí' : noCalifica.has(k) ? 'no' : '',
      derivado: setDeriv.has(k), visita: cita ? `${cita.fecha} ${cita.hora || ''}`.trim() : '', perdido: perdidos.has(k),
      interes: lead?.vehiculo_interes || lead?.interes || '', notas: String(lead?.notas || '').slice(0, 160),
    };
  });

  return {
    desde: desdeIso, hasta: hastaIso, celular: sid ? nombreSes[sid] || '' : '',
    totales: { nuevos: nuevos.length, atendidos: setAt.size, calificados: califica.size, noCalifican: noCalifica.size, derivados: setDeriv.size,
      visitasAgendadas: citasAgendadas.length, visitasEnElRango: citasDelRango.length, perdidos: perdidos.size, ganados: ganados.size, potables: potables.size },
    porDia: dias.map(d => porDia[d]), porCelular, leads,
    visitas: citasDelRango.sort((x, y) => (x.fecha + x.hora).localeCompare(y.fecha + y.hora)).map(c => ({ fecha: c.fecha, hora: c.hora, nombre: c.nombre, celular: nombreSes[c.session_id] || '', motivo: c.motivo, vehiculo: c.vehiculo, estado: c.estado || 'pendiente' })),
  };
}

export function csv(r) {
  const cols = ['primero', 'celular', 'agente', 'nombre', 'telefono', 'etapa', 'atendidoBot', 'califica', 'derivado', 'visita', 'perdido', 'interes', 'notas'];
  const tit = ['Primer contacto', 'Celular', 'Bot', 'Nombre', 'Teléfono', 'Etapa', 'Atendido por bot', 'Califica', 'Derivado', 'Visita', 'Perdido', 'Interés', 'Notas'];
  const val = (l, c) => {
    let v = l[c];
    if (c === 'primero') v = new Date((v - 3 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');
    if (typeof v === 'boolean') v = v ? 'sí' : '';
    return '"' + String(v ?? '').replace(/"/g, '""') + '"';
  };
  return '﻿' + [tit.map(t => '"' + t + '"').join(';'), ...r.leads.map(l => cols.map(c => val(l, c)).join(';'))].join('\r\n');
}

// Preguntas en lenguaje natural: la IA contesta SOLO con los números del ARM
export async function preguntar(ara, pregunta, { desde, hasta, sid } = {}) {
  pregunta = String(pregunta || '').trim().slice(0, 500);
  if (!pregunta) throw new Error('Escribí una pregunta');
  const hoy = hoyISO();
  const hist = rango(sumarDias(hoy, -89), hoy, { sid });                 // histórico de 90 días (serie por día)
  const sel = rango(desde || hoy, hasta || desde || hoy, { sid });        // rango elegido en pantalla (con lista de leads)
  const datos = {
    hoy, ayer: sumarDias(hoy, -1),
    rangoElegido: { desde: sel.desde, hasta: sel.hasta, totales: sel.totales, porCelular: sel.porCelular,
      leads: sel.leads.slice(0, 250).map(l => ({ fecha: isoDe(l.primero), celular: l.celular, bot: l.agente, nombre: l.nombre, etapa: l.etapa, califica: l.califica, derivado: l.derivado, visita: l.visita, perdido: l.perdido, interes: l.interes })),
      visitas: sel.visitas.slice(0, 150) },
    historico90dias: { totales: hist.totales, porDia: hist.porDia, porCelular: hist.porCelular },
  };
  const system = [{ type: 'text', text: `Sos el analista de datos del ARM de Tutu Automotores (concesionaria en Córdoba, Argentina). Respondé en español rioplatense, claro y corto, usando SOLO los datos del JSON que te paso (no inventes números). Si la pregunta pide algo que no está en los datos, decilo y sugerí qué sí se puede ver.
Definiciones: "nuevos" = clientes que escribieron por primera vez ese día; "atendidos" = a los que les respondió un bot (ARA, Laila o Lolo); "calificados" = DNI que calificó crédito; "derivados" = pasados a un vendedor; "visitas agendadas" = citas creadas ese día; "potables" = calificados, derivados o con visita (sin repetir). "hoy" es ${hoy}.
Si conviene, usá viñetas cortas y cifras exactas. No muestres el JSON.` }];
  const msgs = [{ role: 'user', content: [{ type: 'text', text: `DATOS:\n${JSON.stringify(datos)}\n\nPREGUNTA: ${pregunta}` }] }];
  const res = await ara.llamarIA(getSettings(), system, msgs, [], true);
  const texto = (res.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  if (!texto) throw new Error('La IA no pudo responder, probá de nuevo');
  return { respuesta: texto };
}
