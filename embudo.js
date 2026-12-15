// EMBUDO AUTOMÁTICO: cada conversación con mensajes nuevos se acomoda sola en la columna del embudo que corresponde
// (Nuevo lead, En contacto, Visita, Ganado, Perdido… las columnas que tengas armadas).
//  - Espera a que la charla se calme (1 min sin mensajes nuevos) y recién ahí decide, para no gastar IA en cada mensaje.
//  - Decide Gemini leyendo la charla, la columna actual y lo que ya sabe el sistema (citas, derivación, crédito, datos del lead).
//  - Si alguien movió la tarjeta a mano en las últimas horas, se respeta y no la toca.
//  - Sin clave de Gemini usa reglas simples (nuevo → en contacto → visita).
import { EventEmitter } from 'events';
import db, { q } from './db.js';
import wa from './wa.js';
import { esPrivado } from './privado.js';

export const eventos = new EventEmitter();
const now = () => Math.floor(Date.now() / 1000);
const ESPERA_MS = 60 * 1000;          // charla calma antes de decidir
const RESPETAR_MANUAL_H = 12;         // horas que se respeta un movimiento a mano
const QUIEN = 'IA';

let getEtapas = () => [];
export function activo() { return q.getSetting.get('embudo_auto')?.value !== '0'; }
export function setActivo(on) { q.setSetting.run('embudo_auto', on ? '1' : '0'); }

const getEtapaChat = db.prepare('SELECT etapa, updated_at, updated_by FROM chat_etapa WHERE session_id = ? AND jid = ?');
const digitos = (t) => String(t || '').replace(/\D/g, '');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Columnas por su significado (para las reglas sin IA y para frenar retrocesos raros)
function tipoDe(e, i) {
  const n = norm(e.nombre + ' ' + e.id);
  if (/perdid|descart|no interes|no compra|baja/.test(n)) return 'perdido';
  if (/ganad|vendid|cerrad|venta|entregad/.test(n)) return 'ganado';
  if (/visita|cita|agend|turno/.test(n)) return 'visita';
  if (/negoci|propuest|presupuest|credito|financ|calific|document/.test(n)) return 'negociacion';
  if (/contacto|conversa|seguim|calificando|interesad/.test(n)) return 'contacto';
  if (/nuevo|entrante|ingres/.test(n) || i === 0) return 'nuevo';
  return 'otro';
}

const timers = new Map();
export function onMessage({ message }) {
  if (!message || !activo()) return;
  const { session_id: sid, jid } = message;
  if (!/@(s\.whatsapp\.net|lid)$/.test(jid || '')) return;                // solo clientes, no grupos
  if (esPrivado(sid)) return;                                              // celular protegido: no se analiza
  if (['reaction', 'protocol', 'other'].includes(message.type)) return;
  if (message.ts && message.ts < now() - 600) return;                    // mensajes viejos que llegan al reconectar
  const tels = new Set(wa.list().map(s => digitos(s.phone).slice(-10)).filter(Boolean));
  if (tels.has(digitos(jid.split('@')[0]).slice(-10))) return;          // charla entre celulares de Tutu
  const k = sid + '|' + jid;
  clearTimeout(timers.get(k));
  timers.set(k, setTimeout(() => { timers.delete(k); acomodar(sid, jid).catch(e => console.error('📊 Embudo:', e.message)); }, ESPERA_MS));
}

function contexto(sid, jid) {
  const L = q.getLead.get(sid, jid) || {};
  let info = {}; try { info = JSON.parse(db.prepare('SELECT data FROM lead_info WHERE session_id = ? AND jid = ?').get(sid, jid)?.data || '{}'); } catch {}
  let asig = null; try { asig = db.prepare('SELECT vendedor, respondido_at, externo FROM asignaciones WHERE session_id = ? AND jid = ?').get(sid, jid); } catch {}
  let cred = null; try { cred = db.prepare('SELECT * FROM creditos WHERE session_id = ? AND jid = ? ORDER BY updated_at DESC LIMIT 1').get(sid, jid); } catch {}
  const citas = q.citasDeChat.all(sid, jid);
  const datos = [];
  if (citas.length) datos.push('Cita/visita activa: ' + citas.map(c => `${c.fecha} ${c.hora}`).join(', '));
  if (L.visita) datos.push('Visita acordada: ' + L.visita);
  if (asig?.externo) datos.push('Derivado por fuera a un vendedor');
  else if (asig?.vendedor) datos.push('Derivado a un vendedor' + (asig.respondido_at ? ' (ya le escribió)' : ' (todavía no le escribió)'));
  if (cred) datos.push('Crédito consultado: ' + String(cred.resultado || cred.estado || cred.detalle || 'sí').slice(0, 120));
  const interes = info.auto_busca || L.vehiculo_interes || '';
  if (interes) datos.push('Busca: ' + String(interes).slice(0, 120));
  if (info.tipo_operacion || L.financiacion) datos.push('Pago: ' + (info.tipo_operacion || L.financiacion));
  return { datos, citas: citas.length > 0 || !!L.visita };
}

function charla(sid, jid) {
  const msgs = db.prepare(`SELECT from_me, by_bot, ts, type, text FROM messages WHERE session_id = ? AND jid = ? ORDER BY ts DESC LIMIT 40`).all(sid, jid).reverse();
  return msgs.map(m => {
    const t = String(m.text || '').replace(/\s+/g, ' ').trim();
    const quien = !m.from_me ? 'Cliente' : m.by_bot ? 'Bot' : 'Tutu';
    const tipo = m.type === 'text' ? '' : `[${m.type}] `;
    return t || tipo ? `${quien}: ${tipo}${t}`.slice(0, 400) : '';
  }).filter(Boolean);
}

async function decidirConIA(etapas, actual, lineas, datos) {
  const ara = (await import('./ara.js')).default;
  if (!ara.geminiKey()) return null;
  const model = await ara.resolveGemini('gemini-auto');
  const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
  const prompt = `Sos el asistente de ventas de una concesionaria de autos (Tutu Automotores, Córdoba). Tenés que ubicar esta conversación de WhatsApp en la columna correcta del embudo de ventas.
COLUMNAS (en orden, de izquierda a derecha):
${etapas.map((e, i) => `${i + 1}. id="${e.id}" — ${e.nombre}`).join('\n')}
COLUMNA ACTUAL: ${actual ? `"${actual.id}" (${actual.nombre})` : 'ninguna (conversación nueva)'}
DATOS DEL SISTEMA: ${datos.length ? datos.join(' · ') : 'ninguno'}
REGLAS:
- Elegí según en qué punto real está el cliente. Conversación nueva o que recién saluda/pregunta por primera vez → la columna de nuevos.
- Si ya hubo intercambio (le respondimos y el cliente siguió hablando, pidió datos, opciones, financiación) → la de contacto/conversación (o negociación si existe y corresponde).
- Si tiene visita o cita agendada → la de visita.
- Ganado solo si compró, señó, cerró la operación o retiró el auto. Perdido solo si dijo claramente que no le interesa, compró en otro lado o pidió que no le escriban.
- No retrocedas de columna salvo que sea evidente (por ejemplo, canceló la visita). Si no hay motivo claro para moverla, dejala en la actual.
- "Bot" es la asistente virtual; "Tutu" es una persona del equipo.
Respondé SOLO con JSON: {"etapa":"<id de la columna>","motivo":"<frase corta>"}

CONVERSACIÓN (últimos mensajes):
${lineas.join('\n')}`;
  const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'x-goog-api-key': ara.geminiKey(), 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 4096, temperature: 0.1, responseMimeType: 'application/json' } }),
    signal: AbortSignal.timeout(40000),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gemini (${res.status}): ${d?.error?.message || 'error'}`);
  const txt = (d.candidates?.[0]?.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('');
  const j = JSON.parse((txt.match(/\{[\s\S]*\}/) || ['{}'])[0]);
  return etapas.some(e => e.id === j.etapa) ? { etapa: j.etapa, motivo: String(j.motivo || '').slice(0, 160) } : null;
}

// Sin IA: nuevo → en contacto (cuando ya le respondimos y el cliente siguió) → visita (si hay cita)
function decidirConReglas(etapas, actual, sid, jid, citas) {
  const tipos = etapas.map((e, i) => ({ ...e, tipo: tipoDe(e, i) }));
  const de = (t) => tipos.find(e => e.tipo === t);
  const ta = actual ? tipos.find(e => e.id === actual.id)?.tipo : null;
  if (ta === 'ganado' || ta === 'perdido') return null;
  if (citas && de('visita')) return { etapa: de('visita').id, motivo: 'tiene visita agendada' };
  if (ta === 'visita' || ta === 'negociacion') return null;
  const r = db.prepare(`SELECT SUM(from_me = 1) AS nos, SUM(from_me = 0) AS cli FROM messages WHERE session_id = ? AND jid = ?`).get(sid, jid) || {};
  if ((r.nos || 0) > 0 && (r.cli || 0) > 1 && de('contacto')) return { etapa: de('contacto').id, motivo: 'ya hay conversación' };
  if (!actual) return { etapa: (de('nuevo') || tipos[0]).id, motivo: 'conversación nueva' };
  return null;
}

export async function acomodar(sid, jid, { forzar = false } = {}) {
  if (!activo() && !forzar) return null;
  const etapas = getEtapas();
  if (!etapas.length || !q.getChat.get(sid, jid)) return null;
  const fila = getEtapaChat.get(sid, jid);
  const actual = fila ? etapas.find(e => e.id === fila.etapa) || null : null;
  // Movida a mano hace poco: se respeta
  if (!forzar && fila && fila.updated_by !== QUIEN && (fila.updated_at || 0) > now() - RESPETAR_MANUAL_H * 3600) return null;
  const { datos, citas } = contexto(sid, jid);
  const lineas = charla(sid, jid);
  if (!lineas.length) return null;
  let r = null;
  if (!actual && lineas.length <= 1) r = { etapa: (etapas.find((e, i) => tipoDe(e, i) === 'nuevo') || etapas[0]).id, motivo: 'primer mensaje' };
  else {
    try { r = await decidirConIA(etapas, actual, lineas, datos); }
    catch (e) { console.error('📊 Embudo: la IA no pudo decidir, uso reglas:', e.message); }
    if (r === null) r = decidirConReglas(etapas, actual, sid, jid, citas);
  }
  if (!r || r.etapa === actual?.id) return null;
  const t = now();
  q.setEtapa.run(sid, jid, r.etapa, t, QUIEN);
  eventos.emit('etapa', { session_id: sid, jid, etapa: r.etapa, etapa_at: t });
  const nom = etapas.find(e => e.id === r.etapa)?.nombre;
  console.log(`📊 Embudo: ${q.getChat.get(sid, jid)?.name || jid.split('@')[0]} → ${nom}${r.motivo ? ' (' + r.motivo + ')' : ''}`);
  return r;
}

// Mover un chat a la columna de cierto tipo (por ejemplo 'contacto' cuando el vendedor ya le escribió).
// No retrocede tarjetas que ya están más adelante (visita, negociación, ganado, perdido).
export function ponerTipo(sid, jid, tipo, motivo = '') {
  const etapas = getEtapas();
  if (!etapas.length) return null;
  const tipos = etapas.map((e, i) => ({ ...e, tipo: tipoDe(e, i) }));
  const destino = tipos.find(e => e.tipo === tipo);
  if (!destino) return null;
  const fila = getEtapaChat.get(sid, jid);
  const ta = fila ? tipos.find(e => e.id === fila.etapa)?.tipo : null;
  if (fila?.etapa === destino.id || ['visita', 'negociacion', 'ganado', 'perdido'].includes(ta)) return null;
  const t = now();
  q.setEtapa.run(sid, jid, destino.id, t, QUIEN);
  eventos.emit('etapa', { session_id: sid, jid, etapa: destino.id, etapa_at: t });
  console.log(`📊 Embudo: ${q.getChat.get(sid, jid)?.name || jid.split('@')[0]} → ${destino.nombre}${motivo ? ' (' + motivo + ')' : ''}`);
  return destino.id;
}

// Nombre de la columna en la que está un chat (para los informes)
export function nombreEtapa(sid, jid) {
  const fila = getEtapaChat.get(sid, jid);
  if (!fila) return '';
  return getEtapas().find(e => e.id === fila.etapa)?.nombre || '';
}

// Tipo de columna en la que está un chat ('nuevo', 'contacto', 'visita', 'ganado', 'perdido'…) o null
export function tipoDeChat(sid, jid) {
  const fila = getEtapaChat.get(sid, jid);
  if (!fila) return null;
  const etapas = getEtapas();
  const i = etapas.findIndex(e => e.id === fila.etapa);
  return i >= 0 ? tipoDe(etapas[i], i) : null;
}

// Dar un lead por PERDIDO (lo usan ARA y Laila: no calificó con ningún DNI, o dijo que no le interesa). Fuerza la columna.
export function marcarPerdido(sid, jid, motivo = '') {
  const etapas = getEtapas();
  const tipos = etapas.map((e, i) => ({ ...e, tipo: tipoDe(e, i) }));
  const destino = tipos.find(e => e.tipo === 'perdido');
  if (!destino) return null;
  const t = now();
  q.setEtapa.run(sid, jid, destino.id, t, QUIEN);
  eventos.emit('etapa', { session_id: sid, jid, etapa: destino.id, etapa_at: t });
  console.log(`📊 Embudo: ${q.getChat.get(sid, jid)?.name || jid.split('@')[0]} → ${destino.nombre}${motivo ? ' (' + motivo + ')' : ''}`);
  return destino.id;
}

export function start(opts = {}) {
  if (opts.getEtapas) getEtapas = opts.getEtapas;
  wa.on('message', (d) => { try { onMessage(d); } catch (e) { console.error('📊 Embudo:', e.message); } });
  console.log(activo() ? '📊 Embudo automático: prendido (acomoda los chats con mensajes nuevos)' : '📊 Embudo automático: apagado');
}
