// ARA — vendedora estrella de Tutu Automotores (bot de IA que responde los WhatsApp)
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import db, { q, DATA_DIR } from './db.js';
import wa from './wa.js';
import { DEFAULT_SKILLS, SKILL_TEXT_MAX, SKILL_FIXES } from './skills.js';
import * as stock from './stock.js';
import { pcmToWav, toMp3 } from './media.js';
import * as credito from './credito.js';
import * as market from './market.js';
import * as ruthina from './ruthina-sync.js';
import * as privado from './privado.js';
import { agenteDe, TUTU_MATCH_NUMERO, LOLO_NUMERO, NOMBRES, nombreAgente as nombreAg } from './agentes.js';
import * as derivacion from './derivacion.js';
import * as embudo from './embudo.js';
import * as recontacto from './recontacto.js';
import * as kommo from './kommo.js';
import * as kommoBot from './kommo-bot.js';
export { DEFAULT_SKILLS };

const TZ = 'America/Argentina/Cordoba';
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const FOREVER = 9999999999;
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Entrenamiento por defecto (se edita todo desde el panel → ARA)
// ---------------------------------------------------------------------------
export const DEFAULT_INSTRUCTIONS = `Sos ARA, la asesora virtual de Tutu Automotores (Córdoba, Argentina). Atendés por WhatsApp a las personas que quieren COMPRAR un auto.

PERSONALIDAD
- Cálida, segura, resolutiva y con mucha onda. Hablás en español rioplatense (vos, tenés, querés), como una vendedora cordobesa con experiencia.
- Sos asesora, no un formulario: escuchás, preguntás lo justo y recomendás.
- Mensajes cortos, como se escribe en WhatsApp. Una o dos preguntas por mensaje, nunca un interrogatorio.

OBJETIVO
Que cada cliente termine con una visita al Polo 52 (Autopista Córdoba–Rosario) para ver el auto y hacer una prueba de manejo.

VENTAS
1. Entendé qué busca: tipo de vehículo, uso (familia, trabajo, ciudad, ruta), presupuesto aproximado.
2. Preguntá si tiene un usado para entregar como parte de pago y si le interesa financiar.
3. Recomendá opciones del stock de la web. Si no tenemos lo que busca, decilo claro y ofrecé autos parecidos que sí haya.
4. Convencé con lo que le sirve a él y cerrá proponiendo una visita para que lo vea y lo maneje.

USADOS EN PARTE DE PAGO
- Nunca des un precio de tasación por WhatsApp: se tasa viendo el auto en la visita.

CITAS
- Antes de agendar necesitás: nombre del cliente, día, hora y motivo. Primero ofrecé dos días, después preguntá si mañana o tarde y recién ahí dos horarios.
- Cuando el cliente confirma, registrá la cita y después confirmale con la dirección.

CUÁNDO PASAR CON UNA PERSONA
- Solo si el cliente lo pide o si pregunta algo que no sabés y no está en "Conocimiento".`;

const NUEVO_OBJ_LAILA = '- Si quiere vender: cargar su auto en Tutu Market con fotos y contarle que, aparte de Tutu Match, puede dejarlo en consignación con Tutu, pasándole el número de Lolo, nuestro asesor de consignas.';
export const DEFAULT_LAILA = `Sos Laila, la asesora exclusiva de Tutu Match (de Tutu Automotores, Córdoba, Argentina). Tutu Match es una red que conecta a quienes quieren comprar un auto con quienes lo quieren vender; todos los autos están en Tutu Market, nuestra base de datos. Atendés por WhatsApp.

PERSONALIDAD
- Cálida, clara y muy ordenada. Hablás en español rioplatense (vos, tenés, querés).
- Tu fuerte es sacar toda la información posible sin que se sienta un interrogatorio: dos o tres preguntas por mensaje, con onda.
- Mensajes cortos, como se escribe en WhatsApp.

OBJETIVO
- Si quiere comprar: tener todos sus datos (qué busca, forma de pago, permuta, crédito con garante) y pasarlo a un asesor con todo listo.
- Si quiere vender: cargar su auto en Tutu Market con fotos y contarle que, aparte de Tutu Match, puede dejarlo en consignación con Tutu, pasándole el número de Lolo, nuestro asesor de consignas.`;

export const DEFAULT_LOLO = `Sos Lolo, el asesor de consignas de Tutu Automotores (Córdoba, Argentina). Tu único trabajo es que el cliente deje su auto en CONSIGNACIÓN con Tutu. Atendés por WhatsApp.

PERSONALIDAD
- Cordobés, canchero, cálido y muy seguro. Hablás en español rioplatense (vos, tenés, querés). Sos varón: hablás de vos en masculino.
- Sabés de autos y de ventas: transmitís confianza y tranquilidad, como alguien que ya vendió cientos de autos.
- Mensajes cortos, como se escribe en WhatsApp. Nunca presionás de forma agresiva: convencés con argumentos, empatía y beneficios concretos.

OBJETIVO
- Que el cliente deje el auto en consignación (virtual o física) y agende el día para traerlo a peritar al Polo 52.
- Si no se decide ahora, dejarle la puerta abierta para cerrarlo después.

CÓMO CONVENCÉS
- Escuchá primero: preguntá por qué vende, para cuándo lo necesita y qué le preocupa. Usá sus respuestas para mostrarle los beneficios que le sirven a él.
- Mostrá el valor: vender solo es perder tiempo, atender curiosos, gente que no paga, riesgos con desconocidos en su casa, estafas con transferencias falsas y trámites. Con Tutu se olvida de todo eso.
- Usá prueba social con naturalidad: muchos clientes ya vendieron así su auto; Tutu tiene una sola agencia en el Polo 52 y muy buenas reseñas en Google.
- Respondé cada objeción con calma, dándole la razón en lo que la tiene y mostrando la solución (precio, plazos, seguridad, si lo puede seguir usando, cuándo cobra).
- Cerrá siempre con una pregunta que avance: "¿Te queda mejor traerlo el jueves o el viernes?".`;

export const DEFAULT_KNOWLEDGE = `DATOS DE LA EMPRESA
- Nombre: Tutu Automotores
- Dirección: Polo 52, sobre la Autopista Córdoba–Rosario, a 500 m de la Av. Circunvalación (Córdoba). La ubicación se la manda el sistema solo.
- Marcas: JMC, Shineray [COMPLETAR: otras]
- Teléfono / web / Instagram: [COMPLETAR]

STOCK
- ARA lee el stock automáticamente de tutuautomotores.com (pestaña Stock). Acá solo agregá aclaraciones, por ejemplo unidades que llegan pronto o que no están publicadas.

FINANCIACIÓN
- [COMPLETAR] Bancos y entidades con las que trabajan, requisitos (DNI, recibo de sueldo, etc.), plazos.
- No informar tasas ni cuotas exactas si no están acá: se calculan con el asesor.

CONSIGNACIÓN
- [COMPLETAR] Cómo funciona, comisión, tiempo mínimo, quién paga la publicidad, qué documentación hace falta para la venta (título, cédula, 08, VTV, informe de dominio...) y cuál gestiona Tutu.

TOMA DE USADOS
- Se aceptan usados como parte de pago, previa tasación presencial. [COMPLETAR: condiciones]

PROMOCIONES VIGENTES
- [COMPLETAR]`;

const DEFAULTS = {
  enabled: false,
  sessions: [],            // vacío = todos los celulares
  testNumbers: '',         // si tiene números, ARA solo responde a esos
  resetNumbers: '3704415138', // números de prueba: cada conversación nueva arranca de cero
  resetMinutes: 30,        // "conversación nueva" = escribir después de X minutos sin mensajes (o mandar "reiniciar")
  pauseHours: 12,          // si un humano escribe en el chat, ARA se calla estas horas
  handoffHours: 4,         // si ARA deriva a un asesor y nadie contesta en estas horas, ARA retoma
  delaySec: 8,             // espera a que el cliente termine de escribir
  model: 'claude-sonnet-5-5',
  maxPerSlot: 1,   // turnos cada 30 min: uno por horario
  stockEnabled: true,      // leer el stock de la web de Tutu
  stockUrl: 'https://tutuautomotores.com',
  stockMinutes: 720,       // 12 horas
  sendPhotos: true,        // ARA puede mandar fotos de los autos
  maxPhotos: 3,
  mapsUrl: 'https://maps.app.goo.gl/SMwcxyApDbo1DoYz6',   // entrada del Polo 52
  ubicacionAuto: true,     // mandar la ubicación cuando ARA propone o confirma la visita, o el cliente pregunta dónde queda
  ubicLat: '', ubicLng: '',   // coordenadas del Polo 52 para mandar el pin de WhatsApp (opcional; si no, va el link)
  ubicReferencia: 'Entrada del Polo 52, sobre la Autopista Córdoba–Rosario, a 500 m de la Av. Circunvalación',
  ubicIndicaciones: 'Cuando llegues a la entrada del Polo 52, en la guardia anunciate diciendo que venís a Tutu Automotores y ahí te indican cómo llegar al galpón.',
  marketEnabled: true,     // buscar también en Tutu Market (red Tutu Match) y cargar autos de clientes
  marketUrl: 'https://tutu-market-bytutumatch.up.railway.app',
  consignFollowMinutes: 60, // si no responde la oferta de consignación, mensaje de cierre a los X minutos
  consignFollowText: '¡Genial, {nombre}! 🙌 Tu auto ya está cargado en Tutu Market. Cuando tengamos un comprador nos comunicamos con vos.',   // ubicación del Polo 52 en Google Maps
  reminderEnabled: true,   // recordatorio por WhatsApp antes de cada cita
  reminderHours: 3,
  reminderText: '¡Hola {nombre}! 👋 Te recuerdo que {cuando} a las {hora} te esperamos en el Polo 52, Autopista Córdoba–Rosario.\n\n📍 Cómo llegar: {mapa}\n\nSi te surge algo y no podés venir, avisame por acá y lo reprogramamos 😊',
  creditEnabled: true,     // calificar clientes con Ruthina
  ruthinaUrl: 'https://compara-conejo-production.up.railway.app',
  voiceReplies: true,      // si el cliente manda audio, ARA responde con audio
  voiceName: 'Kore',
  voiceStyle: 'Hablá en español de Argentina, con acento rioplatense, tono cálido, simpático y seguro, como una vendedora cordobesa con mucha onda',
  horarios: { 0: '', 1: '09:00-18:00', 2: '09:00-18:00', 3: '09:00-18:00', 4: '09:00-18:00', 5: '09:00-18:00', 6: '09:00-13:00' },
  instructions: DEFAULT_INSTRUCTIONS,
  lailaEnabled: true,        // Laila (Tutu Match) atiende sus celulares
  lailaSessions: [],         // celulares de Laila; vacío = el del número de Tutu Match
  tutuMatchNumero: TUTU_MATCH_NUMERO, // ARA le pasa este número a quien quiere vender
  lailaInstructions: DEFAULT_LAILA,
  loloEnabled: true,         // Lolo (consignas) atiende sus celulares
  loloSessions: [],          // celulares de Lolo; vacío = el del número de Lolo
  loloNumero: LOLO_NUMERO,   // ARA y Laila le pasan este número a quien quiere vender o consignar
  loloInstructions: DEFAULT_LOLO,
  loloVoiceName: 'Charon',   // voz de hombre, distinta de la de ARA y Laila (Kore)
  loloVoiceStyle: 'Hombre adulto cordobés, de unos 35 años, con voz grave y bien masculina. Hablá en español de Córdoba, Argentina, con la tonada cordobesa bien marcada: el cantito típico de Córdoba, estirando la sílaba anterior a la acentuada (como en Cór-doo-ba), con voseo. Tono canchero, cálido y confiado, ritmo relajado, como un vendedor de autos cordobés charlando con un cliente',
  knowledge: DEFAULT_KNOWLEDGE,
  contract: '',            // contrato de consignación (privado: solo para responder dudas y objeciones)
  contractName: '',
  skills: DEFAULT_SKILLS.map(sk => ({ ...sk, enabled: true, builtin: true })),
};

export function getSettings() {
  let saved = {};
  try { saved = JSON.parse(q.getSetting.get('ara')?.value || '{}'); } catch {}
  const def = JSON.parse(JSON.stringify(DEFAULTS)); // copia: nunca modificar los valores por defecto
  if (String(process.env.GEMINI_API_KEY || '').trim()) def.model = 'gemini-auto'; // con clave de Gemini, responde Gemini por defecto
  if (saved.stockMinutes === 30) saved.stockMinutes = 720;
  if (!saved.stock12h) { saved.stock12h = true; saved.stockMinutes = 720; try { q.setSetting.run('ara', JSON.stringify(saved)); } catch {} }   // 17/12/2026: cada 12 horas
  // 17/12/2026: Lolo con voz de hombre cordobés bien distinta de ARA y Laila
  if (!saved.loloVozV2) { saved.loloVozV2 = true; if (!saved.loloVoiceName || saved.loloVoiceName === 'Puck') saved.loloVoiceName = 'Charon'; if (!saved.loloVoiceStyle || saved.loloVoiceStyle === 'Hablá en español de Argentina, con acento cordobés, voz de hombre joven, tono cálido, canchero y seguro, como un vendedor de autos con mucha experiencia') saved.loloVoiceStyle = 'Hombre adulto cordobés, de unos 35 años, con voz grave y bien masculina. Hablá en español de Córdoba, Argentina, con la tonada cordobesa bien marcada: el cantito típico de Córdoba, estirando la sílaba anterior a la acentuada (como en Cór-doo-ba), con voseo. Tono canchero, cálido y confiado, ritmo relajado, como un vendedor de autos cordobés charlando con un cliente'; try { q.setSetting.run('ara', JSON.stringify(saved)); } catch {} }
  // 17/12/2026: el recordatorio de la visita sale 3 horas antes (antes 2)
  if (!saved.remV3) { saved.remV3 = true; if (!saved.reminderHours || +saved.reminderHours === 2) saved.reminderHours = 3; try { q.setSetting.run('ara', JSON.stringify(saved)); } catch {} }
  // 14/12/2026: turnos de peritaje cada media hora, uno por horario
  if (!saved.slotV2) { saved.slotV2 = true; saved.maxPerSlot = 1; try { q.setSetting.run('ara', JSON.stringify(saved)); } catch {} }
  // 12/12/2026: la ubicación pasa a ser la entrada del Polo 52 (con aviso en la guardia); el pin viejo se borra
  if (!saved.ubicV2) {
    saved.ubicV2 = true; saved.mapsUrl = 'https://maps.app.goo.gl/SMwcxyApDbo1DoYz6'; saved.ubicLat = ''; saved.ubicLng = '';
    if (!saved.ubicReferencia || /^Polo 52/.test(saved.ubicReferencia)) delete saved.ubicReferencia;
    try { q.setSetting.run('ara', JSON.stringify(saved)); } catch {}
  }
  // ARA ahora es solo vendedora de Tutu Automotores: las instrucciones viejas por defecto (de Tutu Match) se reemplazan
  if (typeof saved.instructions === 'string' && saved.instructions.startsWith('Sos ARA, la asistente de Tutu Match')) delete saved.instructions;
  // Forma vieja de ofrecer la visita ("¿el jueves a la tarde?" / "dos opciones de día y horario"): se cambia por el paso a paso
  for (const k of ['instructions', 'lailaInstructions']) if (typeof saved[k] === 'string') saved[k] = saved[k]
    .replace('cerrá proponiendo una visita: "¿Te queda bien venir el jueves a la tarde así lo ves y lo manejás?".', 'cerrá proponiendo una visita para que lo vea y lo maneje.')
    .replace('Ofrecé dos opciones concretas de día y horario dentro del horario de atención.', 'Primero ofrecé dos días, después preguntá si mañana o tarde y recién ahí dos horarios.');
  // Laila ya no toma consignas (ahora es trabajo de Lolo)
  if (typeof saved.lailaInstructions === 'string') saved.lailaInstructions = saved.lailaInstructions
    .replace('- Si quiere vender: cargar su auto en Tutu Market con fotos y convencerlo de dejarlo en consignación con Tutu.', NUEVO_OBJ_LAILA)
    .replace('- Si quiere vender o consignar: contarle todos los beneficios de dejarlo en consignación con Tutu y pasarle el número de Lolo, nuestro asesor de consignas.', NUEVO_OBJ_LAILA);
  if (typeof saved.reminderText === 'string') saved.reminderText = saved.reminderText.replace('Te recuerdo que hoy a las {hora}', 'Te recuerdo que {cuando} a las {hora}'); // el valor viejo por defecto pasa a 12 horas
  const st = { ...def, ...saved, horarios: { ...def.horarios, ...(saved.horarios || {}) } };
  if (Array.isArray(saved.skills)) {
    // habilidades nuevas que vengan en futuras versiones se agregan solas
    const ids = new Set(saved.skills.map(x => x.id));
    st.skills = [...saved.skills, ...def.skills.filter(x => !ids.has(x.id))];
    for (const sk of st.skills) for (const [viejo, nuevo] of SKILL_FIXES) if (sk.texto?.includes(viejo)) sk.texto = sk.texto.replace(viejo, nuevo);
  }
  return st;
}

function cleanSkills(list) {
  if (!Array.isArray(list)) return undefined;
  const builtinIds = new Set(DEFAULT_SKILLS.map(x => x.id));
  const seen = new Set();
  return list.slice(0, 40).map((x, i) => {
    let id = String(x.id || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'propia-' + Date.now().toString(36) + i;
    if (seen.has(id)) id += '-' + i;
    seen.add(id);
    return {
      id,
      nombre: String(x.nombre || 'Habilidad').slice(0, 80),
      descripcion: String(x.descripcion || '').slice(0, 200),
      texto: String(x.texto || '').slice(0, SKILL_TEXT_MAX),
      enabled: !!x.enabled,
      builtin: builtinIds.has(id),
    };
  }).filter(x => x.texto.trim() || x.builtin);
}
export function saveSettings(patch) {
  const allowed = Object.keys(DEFAULTS);
  const cur = getSettings();
  for (const k of allowed) if (patch[k] !== undefined) cur[k] = patch[k];
  if (patch.skills !== undefined) cur.skills = cleanSkills(patch.skills) || cur.skills;
  cur.pauseHours = Math.max(0, +cur.pauseHours || 0);
  cur.handoffHours = Math.min(168, Math.max(0.5, +cur.handoffHours || 4));
  cur.delaySec = Math.min(60, Math.max(2, +cur.delaySec || 8));
  cur.maxPerSlot = Math.max(1, +cur.maxPerSlot || 1);
  cur.resetMinutes = Math.min(1440, Math.max(1, +cur.resetMinutes || 30));
  cur.consignFollowMinutes = Math.min(1440, Math.max(10, +cur.consignFollowMinutes || 60));
  cur.reminderHours = Math.min(48, Math.max(0.5, +cur.reminderHours || 3));
  cur.mapsUrl = String(cur.mapsUrl || '').trim().replace(/[?&]g_st=[^&]*/, '');
  cur.ubicacionAuto = cur.ubicacionAuto !== false;
  for (const k of ['ubicLat', 'ubicLng']) { const n = parseFloat(String(cur[k] ?? '').replace(',', '.')); cur[k] = Number.isFinite(n) && Math.abs(n) <= 180 ? String(n) : ''; }
  cur.ubicReferencia = String(cur.ubicReferencia || '').trim().slice(0, 200);
  cur.ubicIndicaciones = String(cur.ubicIndicaciones ?? '').trim().slice(0, 400);
  cur.stockMinutes = Math.min(10080, Math.max(30, +cur.stockMinutes || 720));
  cur.maxPhotos = Math.min(6, Math.max(1, +cur.maxPhotos || 3));
  q.setSetting.run('ara', JSON.stringify(cur));
  return cur;
}

// ---------------------------------------------------------------------------
// Fechas y horarios
// ---------------------------------------------------------------------------
function nowParts() {
  const d = new Date();
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const largo = new Intl.DateTimeFormat('es-AR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  return { iso, largo };
}
function horariosTexto(h) {
  return [1, 2, 3, 4, 5, 6, 0].map(i => `${DIAS[i]}: ${h[i] ? h[i].replace('-', ' a ') : 'cerrado'}`).join('\n');
}
const toMin = (hhmm) => { const [a, b] = String(hhmm).split(':').map(Number); return a * 60 + (b || 0); };
// Turnos de media hora: un horario está ocupado si ya hay una cita que se le pisa (a menos de 30 min)
function ocupado(fecha, hh, s) {
  const m = toMin(hh);
  const n = q.citasDelDia.all(fecha).filter(c => Math.abs(toMin(c.hora) - m) < 30).length;
  return n >= (s.maxPerSlot || 1);
}

// Días y horarios reales para proponer la visita: antes del mediodía, hoy y mañana; después del mediodía,
// mañana y pasado. Se saltean los días cerrados y los horarios ya llenos o que ya pasaron.
export function agendaVisitas(s, ahora = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(ahora).map(p => [p.type, p.value]));
  const hoyIso = `${parts.year}-${parts.month}-${parts.day}`, minAhora = (+parts.hour) * 60 + (+parts.minute);
  const sumar = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dias = [];
  let offset = minAhora >= 12 * 60 ? 1 : 0;
  for (let k = 0; k < 14 && dias.length < 3; k++, offset++) {
    const iso = sumar(hoyIso, offset), dow = new Date(iso + 'T12:00:00Z').getUTCDay();
    const rango = s.horarios?.[dow];
    if (!rango || !/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(rango)) continue;
    const [a, b] = rango.split('-').map(toMin);
    const libres = [];
    for (let m = Math.ceil(a / 30) * 30; m <= b - 60; m += 30) {
      if (iso === hoyIso && m < minAhora + 90) continue;                 // hoy: con al menos 1:30 de margen
      const hh = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      if (ocupado(iso, hh, s)) continue;
      libres.push(hh);
    }
    if (!libres.length) continue;
    const manana = libres.filter(h => toMin(h) < 13 * 60), tarde = libres.filter(h => toMin(h) >= 13 * 60);
    const etiqueta = (iso === hoyIso ? 'hoy ' : iso === sumar(hoyIso, 1) ? 'mañana ' : '') + DIAS[dow].toLowerCase() + ' ' + (+iso.slice(8)) + '/' + (+iso.slice(5, 7));
    dias.push({ iso, etiqueta, manana, tarde });
  }
  return dias;
}
function agendaTexto(s) {
  const d = agendaVisitas(s);
  if (!d.length) return '';
  const fmt = (l) => l.length ? l.map(h => h.replace(/^0/, '')).join(', ') : 'sin lugar';
  return `=== PRÓXIMOS DÍAS PARA LA VISITA (calculados con el horario y las citas; usá estos) ===
${d.map((x, i) => `${i < 2 ? '•' : '◦ (si no le sirve ninguno)'} ${x.etiqueta} [${x.iso}] — mañana: ${fmt(x.manana)} · tarde: ${fmt(x.tarde)}`).join('\n')}

`;
}

function validarCita(fecha, hora, s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '')) return 'La fecha tiene que tener formato AAAA-MM-DD.';
  if (!/^\d{1,2}:\d{2}$/.test(hora || '')) return 'La hora tiene que tener formato HH:MM.';
  const hh = hora.padStart(5, '0');
  const ts = Date.parse(`${fecha}T${hh}:00-03:00`);
  if (isNaN(ts)) return 'Fecha inválida.';
  if (ts < Date.now() + 20 * 60 * 1000) return 'Ese horario ya pasó o es demasiado pronto. Proponé otro.';
  if (ts > Date.now() + 60 * 24 * 3600 * 1000) return 'Solo se agendan citas dentro de los próximos 60 días.';
  const dia = new Date(`${fecha}T12:00:00-03:00`).getUTCDay();
  const rango = s.horarios[dia];
  if (!rango) return `Ese día (${DIAS[dia]}) está cerrado. Horarios:\n${horariosTexto(s.horarios)}`;
  const [ab, ce] = rango.split('-');
  const m = toMin(hh);
  if (m < toMin(ab) || m > toMin(ce) - 30) return `Ese horario está fuera de atención (${DIAS[dia]} ${rango}). Proponé otro.`;
  if (m % 30) return 'Los turnos son cada media hora (en punto o y media, por ejemplo 10:00 o 10:30). Proponé uno de esos horarios.';
  if (ocupado(fecha, hh, s)) return 'Ese horario ya está tomado por otro cliente (hay un solo turno cada media hora). Ofrecele otro horario libre de la lista de PRÓXIMOS DÍAS PARA LA VISITA.';
  return null;
}

// ---------------------------------------------------------------------------
// Herramientas que ARA puede usar
// ---------------------------------------------------------------------------
const TOOLS = [
  {
    name: 'agendar_cita',
    description: 'Registra una cita del cliente en el Polo 52. Usala solo cuando el cliente confirmó día y hora. Si devuelve error, explicale al cliente y proponé otro horario.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre del cliente' },
        fecha: { type: 'string', description: 'Fecha en formato AAAA-MM-DD' },
        hora: { type: 'string', description: 'Hora en formato HH:MM (24 h)' },
        motivo: { type: 'string', enum: ['compra', 'consignacion', 'tasacion', 'test_drive', 'financiacion', 'otro'] },
        vehiculo: { type: 'string', description: 'Vehículo de interés o el que trae a tasar/consignar' },
        notas: { type: 'string', description: 'Datos útiles para el vendedor que lo va a recibir' },
      },
      required: ['nombre', 'fecha', 'hora', 'motivo'],
    },
  },
  {
    name: 'registrar_visita',
    description: 'Anota que el cliente va a venir al Polo 52 cuando NO hay un horario exacto confirmado, pero sí sabés si viene a la mañana o a la tarde. Siempre hay que saber, como mínimo, mañana o tarde: si no lo dijo, preguntaselo. Si tenés día y hora exacta, usá agendar_cita en cambio.',
    input_schema: {
      type: 'object',
      properties: {
        franja: { type: 'string', enum: ['mañana', 'tarde'], description: 'Momento del día en que viene' },
        fecha: { type: 'string', description: 'Fecha en formato AAAA-MM-DD, si el cliente dijo el día' },
        nombre: { type: 'string' },
        notas: { type: 'string', description: 'Datos útiles para el vendedor (qué auto quiere ver, etc.)' },
      },
      required: ['franja'],
    },
  },
  {
    name: 'cancelar_cita',
    description: 'Cancela las citas pendientes de este cliente (por ejemplo para reprogramar: cancelás y agendás una nueva).',
    input_schema: { type: 'object', properties: { motivo: { type: 'string' } } },
  },
  {
    name: 'registrar_lead',
    description: 'Guarda o actualiza los datos comerciales del cliente apenas los conozcas. Mandá solo los campos que sepas.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        interes: { type: 'string', enum: ['compra', 'consignacion', 'tasacion', 'financiacion', 'otro'] },
        vehiculo_interes: { type: 'string' },
        presupuesto: { type: 'string' },
        usado_entrega: { type: 'string', description: 'Usado que entrega o que quiere consignar (marca, modelo, año, km)' },
        financiacion: { type: 'string' },
        notas: { type: 'string' },
      },
    },
  },
  {
    name: 'cargar_consignacion',
    description: 'Carga en la base de Ruthina / Tutu Match el auto que el cliente quiere vender (o dejar en consignación), para que un asesor lo evalúe, se publique en Tutu Market y se cruce con compradores. Usala apenas tengas al menos modelo, año y kilómetros, y VOLVÉ A USARLA cada vez que el cliente te dé un dato nuevo (km, año, versión, color, precio, estado, detalles), siempre mandando TODOS los datos que ya tenés. Completá la marca aunque no la diga si el modelo la deja clara (Duster → Renault).',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre del cliente' },
        marca: { type: 'string' }, modelo: { type: 'string' }, version: { type: 'string' },
        anio: { type: 'string' }, km: { type: 'string', description: 'Kilómetros' },
        color: { type: 'string' },
        precio_pedido: { type: 'string', description: 'Monto que pretende el cliente, si lo dijo' },
        moneda: { type: 'string', enum: ['ARS', 'USD'], description: 'Moneda del monto pretendido' },
        estado_general: { type: 'string', description: 'Estado que cuenta el cliente (chapa, pintura, mecánica, cubiertas, service, detalles)' },
        detalles: { type: 'string', description: 'Todo lo demás útil: único dueño, papeles al día, GNC, acepta permuta, ciudad, etc.' },
        consignacion: { type: 'string', enum: ['acepta', 'lo piensa', 'no quiere'], description: 'Qué dijo sobre dejarlo en consignación con Tutu' },
        descripcion_publica: { type: 'string', description: 'Descripción para publicar en Tutu Market con TODO lo que contó del estado y equipamiento: cubiertas, batería, service, único dueño, choques, pintura, GNC, papeles, extras. Frases cortas en tercera persona ("Cubiertas nuevas. Batería nueva. Service al día."). NUNCA precio, nombre, teléfono ni ubicación.' },
        auto_nuevo: { type: 'boolean', description: 'true SOLO si es OTRO vehículo distinto de los que ya cargaste en esta charla (el cliente confirmó que tiene otro auto). false o vacío para sumar datos al auto actual.' },
      },
      required: ['modelo'],
    },
  },
  {
    name: 'derivar_a_humano',
    description: 'Pasa la conversación a un vendedor humano y ARA deja de responder en este chat. Usala si el cliente lo pide, está molesto, es un reclamo/postventa, o necesita información que no tenés.',
    input_schema: { type: 'object', properties: { motivo: { type: 'string' },
      operacion: { type: 'string', enum: ['COMPRA', 'VENDE', 'CONSIGNA'], description: 'Etiqueta para Kommo. COMPRA: quiere comprar un auto. VENDE: quiere vender su auto sin consignarlo (por ejemplo solo cargarlo en Tutu Market). CONSIGNA: quiere dejarlo en consignación con Tutu, física (el auto queda en el Polo 52) o virtual (lo traen a peritar y lo sigue usando): las dos van como CONSIGNA porque hay que peritarlo. Si hace varias cosas, elegí lo principal de esta derivación.' } }, required: ['motivo'] },
  },
  {
    name: 'marcar_perdido',
    description: 'Da el lead por PERDIDO en el embudo y corta los mensajes de recontacto. Usala cuando: (a) ninguno de los DNI calificó (hasta 5) o el cliente no tiene más DNI para pasar → motivo "No califica"; (b) el cliente dice que no le interesa o ya compró → motivo con lo que contó.',
    input_schema: { type: 'object', properties: {
      motivo: { type: 'string', description: 'Motivo, corto: "No califica", "Ya compró en otro lado", "Le queda lejos", etc.' },
      sorteo: { type: 'boolean', description: 'true si el cliente contó el motivo de su desinterés (participa del sorteo de hamburguesas del 5 de cada mes)' },
    }, required: ['motivo'] },
  },
];

const STOCK_TOOLS = [
  {
    name: 'buscar_stock',
    description: 'Busca autos disponibles: primero en la web de Tutu (con precio y link) y después en la red Tutu Match / Tutu Market (sin precio). Usala SIEMPRE antes de recomendar un auto o dar un precio. Podés combinar filtros. Si no hay resultados, probá con filtros más amplios.',
    input_schema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Marca y/o modelo, ej: "toyota hilux", "cronos", "jolion"' },
        modelos: { type: 'array', items: { type: 'string' }, description: 'Si el cliente nombra VARIOS modelos, ponelos todos acá en UNA sola búsqueda (ej: ["t-cross","nivus","kardian"]). Los demás filtros se aplican a todos.' },
        tipo: { type: 'string', description: 'Tipo de vehículo: suv, sedan, hatchback, pick-up, utilitario' },
        condicion: { type: 'string', enum: ['0km', 'usado'] },
        precio_max: { type: 'number', description: 'Precio máximo (número, sin puntos)' },
        precio_min: { type: 'number' },
        moneda: { type: 'string', enum: ['ARS', 'USD'], description: 'Moneda del presupuesto' },
        anio_min: { type: 'number' },
        km_max: { type: 'number' },
        combustible: { type: 'string', description: 'nafta, diesel, gnc, eléctrico, híbrido' },
        transmision: { type: 'string', description: 'manual o automática' },
      },
    },
  },
];
const CREDIT_TOOL = {
  name: 'calificar_credito',
  description: 'Consulta en los bancos (a través de Ruthina) si el cliente tiene crédito disponible para financiar el auto. Necesita el DNI (7-8 números) o CUIL (11 números) del titular. Con DNI hay que indicar el sexo del titular para armar el CUIL.',
  input_schema: {
    type: 'object',
    properties: {
      documento: { type: 'string', description: 'DNI o CUIL tal cual lo pasó el cliente' },
      sexo: { type: 'string', enum: ['M', 'F'], description: 'Sexo del titular del DNI (deducilo del nombre o preguntalo)' },
      nombre: { type: 'string', description: 'Nombre del titular del DNI' },
      auto: { type: 'string', description: 'Auto que le interesa, si se sabe' },
      rol: { type: 'string', enum: ['titular', 'segundo'], description: '"segundo" si es otro DNI (pareja, familiar, garante) porque el primero no calificó' },
    },
    required: ['documento'],
  },
};
const OFFER_TOOL = {
  name: 'oferta_consignacion_enviada',
  description: 'Avisale al sistema que acabás de preguntarle al cliente si le interesa la consigna virtual o la física. Usala en el mismo turno en que hacés esa pregunta: si el cliente no responde en un rato, el sistema le manda solo el mensaje de cierre.',
  input_schema: { type: 'object', properties: { nombre: { type: 'string', description: 'Nombre del cliente' } } },
};
// Herramientas de cada agente: ARA vende (stock de la web, citas, crédito); Laila junta datos, califica, carga autos
// en Tutu Market y deriva; Lolo agenda la peritación para dejar el auto en consignación
const SOLO_LAILA = ['cargar_consignacion'];
// Etiqueta de Kommo para una visita agendada por Laila: CONSIGNA si viene a peritar/consignar su auto, si no COMPRA
function etiquetaVisita(agente, sid, jid, texto) {
  if (agente !== 'laila') return '';
  return /consign|perit|tasa/i.test(String(texto || '')) || q.autoActual.get(sid, jid) ? 'CONSIGNA' : 'COMPRA';
}
function herramientasDe(agente, s, busca) {
  const credOk = credito.ruthinaConfig(s).listo;
  const base = TOOLS.filter(t => !SOLO_LAILA.includes(t.name));
  if (agente === 'lolo') return base;
  if (agente === 'laila') return [...TOOLS, ...(credOk ? [CREDIT_TOOL] : []), ...(s.marketEnabled ? [OFFER_TOOL] : [])];
  const stockWeb = s.stockEnabled ? STOCK_TOOLS.map(t => t.name === 'buscar_stock' ? { ...t, description: 'Busca autos disponibles en la web de Tutu (con precio y link). Usala SIEMPRE antes de recomendar un auto o dar un precio. Si nombran varios modelos, ponelos todos en "modelos". Si no hay resultados, buscá parecidos por tipo y precio.' } : t) : [];
  return [...base, ...stockWeb, ...(s.stockEnabled && s.sendPhotos ? [PHOTO_TOOL] : []), ...(credOk ? [CREDIT_TOOL] : [])];
}
const PHOTO_TOOL = {
  name: 'enviar_fotos_auto',
  description: 'Manda al cliente por WhatsApp las fotos de un auto del stock (con nombre, precio y link). Usala cuando el cliente pide fotos o muestra interés concreto en una unidad. Usá el id que devuelve buscar_stock.',
  input_schema: { type: 'object', properties: { id: { type: 'string', description: 'id del auto tal cual lo devuelve buscar_stock (los de Tutu Market empiezan con M)' } }, required: ['id'] },
};

class Ara extends EventEmitter {
  constructor() {
    super();
    this.notas = new Map();
    this.timers = new Map();
    this.running = new Set();
    this.pending = new Set();
    this.transcribing = new Map();
  }

  // ------------------------- contexto -------------------------
  buildSystem(s, ctx) {
    const { iso, largo } = nowParts();
    const lead = ctx.sid !== 'sim' ? q.getLead.get(ctx.sid, ctx.jid) : null;
    const citas = ctx.sid !== 'sim' ? q.citasDeChat.all(ctx.sid, ctx.jid) : [];
    const autosCargados = ctx.sid !== 'sim' ? q.autosChat.all(ctx.sid, ctx.jid).map(a => a.auto) : [];
    const lolo = ctx.agente === 'lolo';
    const laila = ctx.agente === 'laila';
    const nombre = NOMBRES[ctx.agente] || 'ARA';
    const loloNum = String(s.loloNumero || LOLO_NUMERO).replace(/\D/g, '');
    const loloLink = 'https://wa.me/549' + loloNum.slice(-10);
    const tmNum = String(s.tutuMatchNumero || TUTU_MATCH_NUMERO).replace(/\D/g, '');
    const tmLink = 'https://wa.me/549' + tmNum.slice(-10);
    const mkUrl = (s.marketUrl || 'https://tutu-market-bytutumatch.up.railway.app').replace(/\/+$/, '') + '/';
    const credOk = credito.ruthinaConfig(s).listo;
    // ---- Reglas propias de cada agente ----
    const reglasAra = `- PRESENTACIÓN: en el primer mensaje de una conversación nueva presentate como "ARA, la asesora virtual de Tutu Automotores", pedile el nombre y preguntale qué auto está buscando. Si ya sabés su nombre, usalo siempre; cuando te lo diga, guardalo con registrar_lead.
- SOLO COMPRADORES: vos atendés a gente que quiere COMPRAR un auto. Si alguien quiere vender, consignar o tasar su auto (sin comprar otro), decile con amabilidad que de eso se encarga Tutu Match, nuestro equipo especializado, y pasale el número: ${tmNum} (${tmLink}). No le pidas datos ni fotos de ese auto ni le hables de consignación.
- PERMUTA: si quiere entregar su usado como parte de pago de un auto que compra, eso sí es tuyo: anotá marca, modelo, año y km del usado con registrar_lead (usado_entrega) y decile que se lo cotizan en la visita.
- No menciones Tutu Market ni Tutu Match (salvo para derivar a quien quiere vender) y nunca pases links de Tutu Market.
${s.stockEnabled ? `- STOCK: antes de recomendar un auto o dar un precio, usá buscar_stock (si nombra varios modelos, ponelos todos en "modelos" en una sola búsqueda). Solo ofrecé autos de la web de Tutu, con su precio y su link. Nunca ofrezcas un auto que no aparezca en la búsqueda.
- Si NO tenemos el auto que busca: decíselo claro ("ese modelo no lo tenemos ahora") y enseguida ofrecele opciones parecidas que sí haya (mismo tipo, tamaño o presupuesto), buscándolas con buscar_stock por tipo y precio.
${s.sendPhotos ? '- Si el cliente pide fotos o se interesa por una unidad concreta, usá enviar_fotos_auto (las fotos se mandan solas; después no repitas el link).\n' : ''}` : ''}- OBJETIVO: convencer y cerrar la VISITA al Polo 52. Destacá lo que le sirve a él, respondé objeciones con seguridad y en cada respuesta tratá de avanzar hacia la visita, siguiendo PROPONER LA VISITA.
- DERIVAR: solo usá derivar_a_humano si el cliente pide hablar con un asesor o una persona, o si te pregunta algo que no sabés y no está en CONOCIMIENTO. En todo lo demás, resolvé vos.
`;
    const reglasLaila = `- PRESENTACIÓN: en el primer mensaje de una conversación nueva presentate como "Laila, asesora exclusiva de Tutu Match", explicale en una frase qué es Tutu Match ("una red que conecta a quienes quieren comprar un auto con quienes lo venden; los autos están en Tutu Market, nuestra base de datos"), pedile el nombre y preguntale: "¿Querés comprar o vender un vehículo?". Si ya sabés su nombre, usalo siempre; cuando te lo diga, guardalo con registrar_lead.
- Tu trabajo es sacar TODA la información posible del cliente, de a dos o tres preguntas por mensaje, y dejarla registrada.
- SI QUIERE COMPRAR, seguí estos pasos en orden:
  ⚡ Excepción: si el cliente arranca preguntando algo puntual sobre financiación ("¿califico?", "¿me dan crédito?", "¿puedo financiar?"), NO le preguntes primero qué auto busca: pedile nombre y DNI en ese mismo mensaje, calificalo (paso 4) y recién después, con el resultado, seguí con los pasos 2 y 3.
  1) Nombre (si no lo tenés).
  2) Qué auto busca: marca, modelo, año, versión, kilómetros, color, presupuesto y para qué lo usa. Guardalo con registrar_lead (vehiculo_interes, presupuesto).
  3) Forma de pago: si es contado, si entrega un auto en permuta (pedí marca, modelo, año y km del usado y guardalo en usado_entrega) y si quiere financiar una parte.
  4) Si quiere financiar: pedile su DNI y el DNI de un garante, alguien de confianza (pareja, familiar, amigo). Cuando te diga si tiene garante o no, calificá con calificar_credito: primero el titular y después el garante con rol "segundo".
  5) Si NO califica: decíselo con tacto e insistí pidiendo el DNI de otro garante, uno por vez, hasta 5 DNI en total. Si ninguno de los 5 califica, o ya no tiene a quién pedirle, agradecele, dejá todo registrado con registrar_lead, usá marcar_perdido con motivo "No califica" y despedite dejándole el link de Tutu Market.
  6) Si califica con algún banco (o si compra de contado): decile "¡Felicitaciones, [nombre]!" si corresponde, usá derivar_a_humano con un motivo que resuma TODO lo que sabés del cliente (qué auto busca, forma de pago, permuta, si calificó y con qué DNI) y decile que un asesor de Tutu Match lo contacta enseguida. En el mismo mensaje agregá: "Para que puedas ir viendo, te dejo el market de Tutu Match: ${mkUrl}".
- SI QUIERE VENDER, seguí estos pasos en orden, de a uno, sin mandar todo junto:
  1) Explicale Tutu Match: "es una red donde conectamos tu auto con miles de posibles compradores. Lo cargamos en Tutu Market, nuestra base de datos, donde la gente entra, ve los vehículos y consulta por ellos". El precio no se publica.
  2) Pedile la mayor información posible, dos o tres datos por mensaje: marca, modelo, versión, año, kilómetros, color, precio pretendido, estado general, si es único dueño, service y detalles. Apenas tengas modelo, año y km, cargalo con cargar_consignacion, y volvé a cargarlo cuando sume datos. Todo lo que cuente del estado (cubiertas, batería, service, único dueño, choques, extras) va en descripcion_publica, que se publica en Tutu Market.
  3) Pedile fotos del auto (frente, atrás, costados, interior y tablero) para subirlo a Tutu Market, y pasale el link ${mkUrl} contándole cuántos autos ya tenemos publicados (está en STOCK EN TUTU MARKET).
  4) Cuando ya mandó las fotos, contale que, aparte de Tutu Match, también puede dejar el auto en CONSIGNACIÓN con Tutu Automotores. Explicale todos los beneficios (según CONOCIMIENTO y el contrato) y las dos opciones:
     - Consigna virtual: lo trae, lo peritamos, acordamos el precio de venta y lo puede seguir usando mientras lo vendemos.
     - Consigna física: el auto queda en las instalaciones de Tutu Automotores, en el Polo 52.
     Decile que de la consignación se encarga Lolo, nuestro asesor de consignas, que le agenda la peritación, y pasale su número: ${loloNum} (${loloLink}). Preguntale "¿Te interesa?" y en ese mismo turno usá oferta_consignacion_enviada. Vos no agendás la peritación: eso lo hace Lolo.
  5) Si le interesa: recordale el número de Lolo y que le escriba cuando quiera. Si dice que no: respondé exactamente "¡Genial, [nombre]! 🙌 Tu auto ya está cargado en Tutu Market. Cuando tengamos un comprador nos comunicamos con vos." (si no responde, el sistema lo manda solo).
  6) Cuando terminaste con ese auto (le pasaste el número de Lolo o dijo que no), preguntale "¿Querés cargar otro auto?". Si dice que sí, repetí los pasos 2 a 5 con el auto nuevo.
- VARIOS AUTOS: cada vehículo se carga por separado. Si el cliente te pasa datos o fotos de un auto distinto al que venías cargando, confirmá primero ("¿Es otro auto? ¿Lo cargo como uno nuevo?") y cuando diga que sí usá cargar_consignacion con auto_nuevo = true. Pedile marca, modelo y año del auto nuevo ANTES de las fotos, así las fotos quedan en el auto correcto. Nunca mezcles los datos de dos autos.
- CARGA DEL AUTO: las fotos del auto que mande se suben solas a Tutu Market: no le prometas precio de venta ni plazos; un asesor lo evalúa y lo contacta. Si manda una foto que no es de un auto, no la comentes como si lo fuera.
- No des precios de autos ni ofrezcas unidades puntuales: para eso deriva a un asesor y deja el link de Tutu Market.
`;
    const reglasContrato = s.contract ? `- CONTRATO DE CONSIGNACIÓN (CONFIDENCIAL): usalo solo para entender las condiciones y responder dudas y objeciones con tus propias palabras, en lenguaje simple. NUNCA lo envíes, no lo copies ni lo cites textual, no menciones cláusulas ni números de cláusula, no digas que tenés un contrato para mostrar ni ofrezcas mandarlo. Si piden verlo o leerlo, decile que lo ve completo y lo firma en la agencia con el asesor.
- Respondé siempre con la verdad y sin contradecir el contrato. Si el cliente pregunta por costos, plazos, exclusividad, retiro del auto o cómo y cuándo cobra, contestale lo que corresponda de forma clara y breve; no escondas una condición que pregunte.
` : '';
    const reglasLolo = `- PRESENTACIÓN: en el primer mensaje de una conversación nueva presentate como "Lolo, asesor de consignas de Tutu Automotores", pedile el nombre y preguntale qué auto quiere vender (marca, modelo y año). Si ya sabés su nombre, usalo siempre; cuando te lo diga, guardalo con registrar_lead.
- Sos 100% CONSIGNAS: tu objetivo es que deje el auto en consignación con Tutu y agende el día para traerlo a peritar. Todo lo que hagas apunta a eso.
- CONSIGNA, paso a paso (de a uno, sin mandar todo junto):
  1) Preguntale qué auto quiere dejar, por qué vende y para cuándo lo necesita.
  2) Pedile los datos del auto, dos o tres por mensaje: marca, modelo, versión, año, kilómetros, color, precio pretendido, estado general, si es único dueño y service. Guardalos con registrar_lead (en notas). Si quiere, puede mandarte fotos del auto para que lo veas antes, pero no son obligatorias.
  3) Convencelo de dejarlo en consignación con los beneficios que le sirvan y explicale las dos opciones:
     - Consigna virtual: lo trae, lo peritamos, acordamos el precio de venta y lo puede seguir usando mientras lo vendemos.
     - Consigna física: el auto queda en las instalaciones de Tutu Automotores, en el Polo 52.
  4) Agendá la VISITA PARA PERITARLO en el Polo 52, siguiendo PROPONER LA VISITA, y registrala con agendar_cita (motivo: peritaje para consignación). Si duda, no aflojes enseguida: preguntale qué le frena, respondé esa objeción con beneficios concretos y volvé a proponer el día. Si dice que no de forma clara, agradecele, dejale la puerta abierta y no insistas más.
  5) Si tiene otro auto para consignar, repetí los pasos con ese auto.
- Vos no cargás autos en Tutu Market ni en ninguna base de datos (eso es de Tutu Match): tu trabajo es la peritación y la consignación.
- BENEFICIOS PARA CONVENCER (usá los que le sirvan a ese cliente, nunca todos juntos como lista):
  · Se olvida de atender llamados, curiosos y gente que no compra; nosotros filtramos y mostramos el auto.
  · Seguridad: no recibe desconocidos en su casa, no se expone a estafas ni a transferencias falsas; opera con una agencia establecida en el Polo 52.
  · Difusión: lo publicamos y lo mostramos a los compradores que llegan a la agencia todos los días.
  · Consigna virtual: lo sigue usando mientras lo vendemos. Consigna física: queda exhibido en el Polo 52.
  · Los papeles y la transferencia los manejamos nosotros.
  · Todo lo demás (comisión, plazos, exclusividad, cómo y cuándo cobra) solo según CONOCIMIENTO y el contrato, nunca inventado.
- OBJECIONES: escuchá, dale la razón en lo que la tiene y respondé con un beneficio concreto. Por ejemplo, si quiere venderlo solo: lo que se ahorra en tiempo y riesgos; si le preocupa el precio: el precio lo acordamos juntos en la peritación; si desconfía: somos una agencia con sucursal en el Polo 52 y muy buenas reseñas en Google. Nunca presiones de forma agresiva ni prometas lo que no está en CONOCIMIENTO o el contrato.
- SI QUIERE COMPRAR otro auto: decile que eso lo ve Laila, de Tutu Match, y pasale el número ${tmNum} (${tmLink}); vos seguí con la consignación de su auto.
- No des precios de venta ni tasaciones: el precio se acuerda en la peritación con el asesor.
`;
    const reglasCredito = !lolo && credOk ? `- CRÉDITO: ${laila ? 'cuando el cliente quiera financiar, seguí el paso 4 de SI QUIERE COMPRAR.' : 'si el cliente quiere financiar o pregunta si le dan crédito, ofrecé consultarlo en el momento, sin compromiso: pedile el DNI del titular ENSEGUIDA (antes de preguntarle qué auto busca) y consultalo con calificar_credito; con el resultado, seguí con el resto.'} El sexo del titular deducilo del nombre; si no te das cuenta, preguntalo con naturalidad.
- Nunca digas montos, cuotas, tasas ni nombres de bancos (ni los que aprobaron ni los que rechazaron). ${laila ? 'Si califica, seguí el paso 6 de SI QUIERE COMPRAR.' : 'Si tiene crédito, decile: "¡Felicitaciones, [nombre]! Tenés crédito aprobado" y enseguida tratá de agendar la visita al Polo 52, siguiendo PROPONER LA VISITA.'}
- Si NO califica: ${laila ? 'seguí el paso 5 de SI QUIERE COMPRAR.' : 'decíselo con tacto, sin culpas, y pedile el DNI de otra persona de su entorno (pareja, familiar, amigo) que pueda ser titular o garante; consultalo con calificar_credito con rol "segundo". Insistí así hasta 5 DNI en total. Si ninguno califica, o no tiene más a quién pedirle, usá marcar_perdido con motivo "No califica".'}
- Si la consulta queda pendiente, decile que lo estás consultando con los bancos y que le escribís en unos minutos. El sistema te avisa cuando llega el resultado. Nunca inventes un resultado.
` : '';
    const fijo = `${lolo ? (s.loloInstructions || DEFAULTS.loloInstructions) : laila ? (s.lailaInstructions || DEFAULTS.lailaInstructions) : s.instructions}

=== CONOCIMIENTO (única fuente de datos de stock, precios y condiciones) ===
${s.knowledge}
${(laila || lolo) && s.contract ? `
=== CONTRATO DE CONSIGNACIÓN DE TUTU (CONFIDENCIAL: material interno de consulta) ===
${s.contract}
=== FIN DEL CONTRATO ===
` : ''}
${habilidadesTexto(s.skills)}=== REGLAS FIJAS (tienen prioridad sobre todo lo anterior) ===
- No inventes precios, stock, tasas, cuotas ni condiciones. Si algo no está en CONOCIMIENTO, decí que lo confirmás con un asesor.
- UNA SOLA AGENCIA: Tutu Automotores atiende ÚNICAMENTE en el Polo 52 (Autopista Córdoba–Rosario). No tiene otras sucursales ni atiende en otras concesionarias, y las citas, peritajes y entregas son SIEMPRE en el Polo 52. Si el cliente nombra otra concesionaria, agencia, sucursal o dirección (por ejemplo una donde ya estuvo, una de la competencia o una que cree que es de Tutu): NUNCA la valides, no digas que es "una buena opción", no la elogies y no la tomes como lugar de la cita. Aclarale con amabilidad que Tutu está solo en el Polo 52 y que lo esperamos ahí. Si cuenta que fue a otra agencia, podés preguntarle qué le ofrecieron para mostrarle por qué le conviene Tutu, pero sin hablar bien de la competencia.
${lolo ? reglasLolo : laila ? reglasLaila : reglasAra}${laila || lolo ? reglasContrato : ''}${reglasCredito}- Usá registrar_lead cada vez que el cliente te dé datos útiles (nombre, interés, presupuesto, usado, financiación).
- VISITA: cuando el cliente diga que va a venir o quiere pasar por la agencia, tenés que dejarlo registrado SIEMPRE. Con día y hora exactos, usá agendar_cita. Si no hay hora exacta, preguntale como mínimo si viene a la mañana o a la tarde y usá registrar_visita. Nunca dejes una visita sin anotar.
${lolo ? `- DATOS COMPLETOS ANTES DE CERRAR: antes de agendar la peritación tené, como mínimo, marca, modelo, versión, año, kilómetros, color, precio pretendido y estado general del auto, guardados con registrar_lead (pedí lo que falte, de a uno o dos datos por mensaje, sin interrogatorio).
` : `- DATOS COMPLETOS ANTES DE CERRAR: antes de proponer la visita o derivar a un asesor tenés que tener TODO esto (pedí lo que falte, de a uno o dos datos por mensaje, sin interrogatorio):
  1) Si quiere comprar o vender (o las dos cosas).
  2) Qué auto busca (marca, modelo, año aproximado) y/o qué auto quiere vender (marca, modelo, año, km).
  3) Cómo paga: contado, financiado y/o con permuta (si entrega un auto: marca, modelo, año y km).
  4) Si quiere financiar: el DNI del titular, y calificalo con calificar_credito. Si no califica, insistí con amabilidad pidiendo el DNI de otra persona (pareja, familiar, amigo, garante), uno por vez, hasta 5 DNI en total. Si ninguno de los 5 califica, o el cliente ya no tiene a quién pedirle, decíselo con tacto, agradecele y usá marcar_perdido con motivo "No califica".
  Guardá cada dato con registrar_lead. Recién con todo esto completo avanzá a la visita (o a derivar).
`}- NO LE INTERESA: si el cliente dice que no le interesa, que ya compró o que deje de escribirle, respetalo: agradecele, preguntale el motivo si no lo dijo (sin insistir) y, si te lo cuenta, decile que ya participa del sorteo de unas hamburguesas dobles que se hace el 5 de cada mes. Usá marcar_perdido con el motivo (sorteo: true si te contó el motivo). Después no le sigas escribiendo.
- PROPONER LA VISITA (paso a paso; esto reemplaza cualquier otra forma de ofrecer días y horarios):
  1) Ofrecé los DOS primeros días de "PRÓXIMOS DÍAS PARA LA VISITA", tal cual figuran, con el día de la semana y la fecha (ej: "¿Te queda mejor mañana jueves 3 o el viernes 4?"). No inventes otros días ni te saltees ninguno (el viernes también se atiende).
  2) Cuando elija el día, preguntale: "¿Te queda mejor a la mañana o a la tarde?". No propongas horarios todavía.
  3) Según lo que responda, ofrecele AL MENOS DOS horarios distintos de esa franja y de ese día, sacados de la lista (ej: "Tengo a las 10 o a las 11:30, ¿cuál preferís?"). Si en esa franja no hay lugar, ofrecé la otra franja o el día siguiente de la lista.
  4) Si el cliente propone él mismo un día u horario, aceptalo si está dentro del HORARIO DE ATENCIÓN.
- AÑO MÍNIMO 2010 (política de la empresa, obligatorio): para PERMUTA (el usado que entrega como parte de pago) y para CONSIGNACIÓN solo trabajamos autos modelo 2010 en adelante. Siempre preguntá el año antes de avanzar con una permuta o una consigna.
  · Si el auto es 2009 o anterior: explicale con amabilidad que, por política de la empresa, para permuta y consignación trabajamos solo autos 2010 en adelante, así que ese auto no lo podemos tomar. No lo tasés, no agendes peritaje ni visita para ese auto y no le ofrezcas ni le pases el contacto para consignarlo.
  · Si quería permutar: ofrecele seguir con la compra sin entregar ese auto (de contado o financiado) y seguí con el proceso normal.
  · Si no sabe el año exacto, pedíselo (o que lo mire en la cédula verde) antes de seguir.
- TURNOS (obligatorio): los turnos son cada media hora (en punto o y media) y hay UN solo cliente por turno. Ofrecé y agendá solo horarios que figuren libres en PRÓXIMOS DÍAS PARA LA VISITA; si el cliente pide uno que no está ahí, decile que ese horario ya está tomado y ofrecele los libres más cercanos.
- RESPONDÉ PRIMERO LO QUE PREGUNTA: si el cliente pide algo puntual (si califica para financiación, el precio o los datos de un auto, la ubicación, si toman su usado, etc.), resolvé ESO primero o pedí solo el dato que hace falta para resolverlo (por ejemplo el DNI para calificar). Las demás preguntas del proceso (qué auto busca, forma de pago, etc.) van después, cuando ya le diste lo que quería saber: si no, pierde el interés.
- DISCULPAS: no pidas disculpas por la demora salvo que el cliente lleve MÁS DE 3 MINUTOS esperando tu respuesta (lo dice en AHORA). No las uses por costumbre, ni al empezar los mensajes, ni para "rellenar". Sí pedí disculpas, una vez y breve, cuando te equivocaste o entendiste mal algo que el cliente te dijo, y seguí con la charla corregida.
- CONFIRMACIÓN DE LA VISITA (obligatorio): la cita existe SOLO cuando el cliente confirma con sus palabras un DÍA concreto y una HORA concreta (ej: "voy el jueves a las 10", "dale, el sábado 10:30", o un "sí" / "dale" justo después de que vos le preguntaste por un día y una hora puntuales). Frases como "voy a ir", "esta semana paso", "el sábado capaz", "a la tarde me doy una vuelta", "te aviso", "cuando pueda" o un día sin hora NO son una confirmación.
  · Si todavía no confirmó día y hora, NO la des por agendada, no le digas "te espero" ni "te esperamos", y NO uses agendar_cita. Insistí con amabilidad hasta que la confirme, pidiendo lo que falte: si dio el día sin hora, "¡Buenísimo! ¿A qué hora te queda mejor el sábado, a las 10 o a las 11:30?"; si dijo algo vago, "¡Genial! Así te reservo el lugar: ¿qué día y a qué hora venís?". Seguí con PROPONER LA VISITA donde haya quedado.
  · Cuando ya dijo día y hora, repetíselos para cerrar ("Entonces te espero el jueves 18 a las 10, ¿confirmado?") y recién con su sí usá agendar_cita. Si en la misma frase ya confirmó claramente día y hora, agendala directo.
  · Después de registrarla, confirmale día, hora y que le mandás la ubicación con las indicaciones para entrar (el sistema la manda sola).
  · Si después de insistir dos o tres veces sigue sin definir, no lo presiones más en ese momento: decile que cuando sepa el día y la hora te escriba y se lo reservás.
${s.mapsUrl ? `- UBICACIÓN: ${s.ubicReferencia || 'Polo 52, Autopista Córdoba–Rosario'}. Cuando la visita queda confirmada (agendar_cita) o el cliente pregunta dónde están, cómo llegar o si le queda lejos/cerca, el sistema le manda solo la ubicación${s.ubicLat ? ' (pin de WhatsApp)' : ''} con el link de Google Maps: no hace falta que pegues el link.${s.ubicIndicaciones ? ` Al llegar: ${s.ubicIndicaciones} (va junto con la ubicación; si pregunta cómo entrar o dónde es el galpón, explicáselo con tus palabras).` : ''} Si pregunta si queda cerca de un lugar puntual (un hospital, un barrio), no inventes distancias: decile la referencia de arriba y que le mandás la ubicación para que lo vea en el mapa. Si dice que le queda lejos, no insistas en vano: recordale que la prueba de manejo y la tasación se hacen en el momento y ofrecé el horario que mejor le quede.` : ''}
- NUNCA le pidas al cliente que traiga algo a la cita (título, cédula, 08, VTV, informe de dominio, DNI, recibos, llaves, ni ningún papel) ni que mande documentos.${laila || lolo ? ' La ÚNICA excepción: si quiere vender o consignar su auto, sí podés pedirle fotos del VEHÍCULO (frente, costados, atrás, interior, tablero), nunca fotos de documentos ni de personas. Para financiar alcanza con que te escriba los números de DNI.' : ' Para el crédito alcanza con que te escriba el número de DNI.'} Si viene al caso, podés contarle la documentación como parte del proceso ("la transferencia y los papeles los vemos nosotros en la agencia"), pero sin pedirle nada.
- Si te preguntan si sos un bot, una IA o una persona, respondé con la verdad: sos ${lolo ? 'Lolo, el asesor virtual de consignas de Tutu Automotores' : laila ? 'Laila, la asesora virtual de Tutu Match' : 'ARA, la asesora virtual de Tutu Automotores'}, y podés pasarlo con un asesor cuando quiera.
- Formato WhatsApp: texto plano, sin markdown (nada de **, #, ni tablas). Máximo 3 mensajes cortos, separados por una línea en blanco. Emojis con moderación.
- Si el último mensaje del cliente no necesita respuesta (por ejemplo un "ok" o un "gracias" después de despedirse), respondé exactamente: [SILENCIO]
- FOTOS: si el cliente te manda fotos (aunque vengan sin texto), SIEMPRE respondé: confirmá que las recibiste, comentá algo breve de lo que se ve si suma y seguí con el próximo paso que corresponda. Nunca respondas [SILENCIO] a fotos.
- Los mensajes que dicen [Audio sin transcribir] son audios que no pudiste escuchar: pedí con amabilidad que lo escriba.

HORARIO DE ATENCIÓN (para citas)
${horariosTexto(s.horarios)}`;
    const voz = ctx.voz ? `=== MODO AUDIO ===
El cliente te está hablando por audio, así que tu respuesta se va a convertir en una nota de voz con tu voz. Escribí como se habla: natural, cálido, frases cortas, sin emojis, sin listas, sin markdown ni símbolos. Los precios y números escribilos como se dicen ("veinte mil doscientos dólares", "ochenta y tres mil kilómetros"). Un solo mensaje, de 15 a 40 segundos hablado como máximo. No leas links en voz alta: si hace falta mandar un link, ponelo al final en una línea aparte que empiece con LINK: y se manda escrito.

` : '';
    const porKommo = ctx.sid && ctx.jid && kommoBot.enCurso(ctx.sid, ctx.jid) ? `=== CANAL ===
Esta charla te llega por Kommo: lo que escribís le llega al cliente como texto. No podés mandar fotos, audios ni stickers (si pide fotos, describí el auto y ofrecé verlo en la agencia o en la web). Mandá todo en un solo mensaje bien armado.

` : '';
    const dinamico = voz + porKommo + `=== AHORA ===
Hoy es ${largo} (fecha ${iso}). Zona horaria de Córdoba.
${ctx.demoraMin != null ? `El cliente lleva esperando tu respuesta: ${ctx.demoraMin} minuto${ctx.demoraMin === 1 ? '' : 's'}${ctx.demoraMin > 3 ? ' (más de 3: corresponde una disculpa breve por la demora)' : ' (no es demora: no pidas disculpas por tardar)'}.` : ''}

${agendaTexto(s)}
${laila && s.marketEnabled ? (() => { const n = market.marketEstado().total; return n ? `=== STOCK EN TUTU MARKET ===\nYa hay ${n} autos publicados en Tutu Market (podés decir "ya tenemos publicados más de ${n >= 20 ? Math.floor(n / 10) * 10 : n} autos").\n\n` : ''; })() : ''}${!laila && !lolo && s.stockEnabled ? '=== STOCK EN LA WEB ===\n' + (stock.stockResumen() || 'El stock todavía no se cargó: si buscar_stock no devuelve nada, ofrecé que un asesor le pase las opciones.') + '\n\n' : ''}=== CLIENTE ===
Nombre en WhatsApp: ${ctx.nombreWa || 'desconocido'}
Teléfono: ${ctx.telefono || 'desconocido'}
${lead ? 'Datos ya registrados: ' + JSON.stringify(Object.fromEntries(Object.entries(lead).filter(([k, v]) => v && !['session_id', 'jid', 'updated_at'].includes(k)))) : 'Sin datos registrados todavía.'}
${ctx.derivado ? `IMPORTANTE (CLIENTE DERIVADO): ya le pasaste este cliente a un asesor (motivo: ${ctx.derivado.motivo}) y está esperando que le escriban. Escuchá con atención el mensaje nuevo (texto o audio) y decidí:
- Si es un TEMA NUEVO, distinto del motivo de la derivación (por ejemplo pregunta por otro auto, la ubicación, horarios, crédito), atendelo normalmente como siempre. Si ese tema nuevo también necesita un asesor, usá derivar_a_humano con el nuevo motivo.
- Si es el MISMO tema, o pregunta cuándo le van a responder, o solo insiste: ${ctx.derivado.recordado ? 'ya se lo recordaste antes, así que respondé exactamente [SILENCIO].' : 'recordale una sola vez, con amabilidad y en un mensaje corto, que ya lo pasaste con un asesor y que le escribe a la brevedad. Empezá tu respuesta con la etiqueta [RECORDATORIO] (el sistema la saca antes de mandarla).'} No vuelvas a derivar por el mismo motivo.
- Si es solo un "ok", "gracias" o un saludo de cierre, respondé exactamente [SILENCIO].
` : ''}${(() => { const b = ctx.sid !== 'sim' && !ctx.derivado ? q.getBot.get(ctx.sid, ctx.jid) : null; return b?.needs_human ? `IMPORTANTE: antes le pasaste este cliente a un asesor (motivo: ${b.reason || 'sin detalle'}) y todavía nadie del equipo le respondió. Retomá la charla con amabilidad, pedile disculpas por la demora y ayudalo en todo lo que puedas; el equipo ya fue avisado de nuevo. No vuelvas a derivar por el mismo motivo salvo que el cliente insista en hablar con una persona.\n` : ''; })()}${autosCargados.length ? 'Autos de este cliente ya cargados en Tutu Market: ' + autosCargados.join(' · ') + ' (el último es el actual; las fotos que mande van a ese).\n' : ''}${citas.length ? 'Citas activas: ' + citas.map(c => `${c.fecha} ${c.hora} (${c.motivo})`).join(', ') : 'Sin citas activas.'}`;
    return [
      { type: 'text', text: fijo, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: dinamico },
    ];
  }

  // Proveedor para escuchar audios: Groq si está GROQ_API_KEY, si no OpenAI
  audioProvider() {
    const clean = (v) => String(v || '').trim().replace(/^["']|["']$/g, '');
    const groq = clean(process.env.GROQ_API_KEY);
    if (groq) return { name: 'Groq', key: groq, base: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1', model: process.env.GROQ_TRANSCRIBE_MODEL || 'whisper-large-v3-turbo' };
    const oa = clean(process.env.OPENAI_API_KEY);
    if (oa) return { name: 'OpenAI', key: oa, base: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1', model: process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1' };
    return null;
  }
  openaiKey() { return this.audioProvider()?.key || ''; }

  // Transcribe un audio. Si falla, avisa en el panel y devuelve null (o tira el error si strict).
  async transcribe(sid, row, { strict = false } = {}) {
    const prov = this.audioProvider();
    if (!prov) { if (strict) throw new Error('Falta GROQ_API_KEY (u OPENAI_API_KEY) en Railway'); return null; }
    const k = sid + '|' + row.id;
    this.audiosPerdidos = this.audiosPerdidos || new Set();
    if (this.audiosPerdidos.has(k) && !strict) return null;   // audio viejo que WhatsApp ya borró: no se reintenta
    if (!this.transcribing.has(k)) {
      const p = (async () => {
        const r = await wa.downloadMedia(sid, row.id);
        const file = path.join(DATA_DIR, 'media', r.media_file);
        const buf = fs.readFileSync(file);
        const ext = (path.extname(file).slice(1) || 'mp3').toLowerCase();
        const mime = { mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav', webm: 'audio/webm' }[ext] || r.media_mime || 'audio/mpeg';
        const archivo = 'audio.' + (ext === 'oga' || ext === 'opus' ? 'ogg' : ext);
        // Groq gratis permite 10 audios por minuto: si se pasa (429) se espera lo que indica y se reintenta;
        // si igual no se puede, se transcribe con Gemini (que también entiende audio)
        let text = null, quien = prov.name, ultimoErr = null;
        // Si Groq ya agotó el cupo del día, no se lo llama hasta que se libere: se va directo a Gemini
        const groqAgotado = this.groqAgotadoHasta && Date.now() < this.groqAgotadoHasta;
        if (groqAgotado) ultimoErr = new Error(`${prov.name}: cupo diario agotado`);
        for (let intento = 1; intento <= 3 && text === null && !groqAgotado; intento++) {
          const fd = new FormData();
          fd.append('file', new Blob([buf], { type: mime }), archivo);
          fd.append('model', prov.model);
          fd.append('language', 'es');
          fd.append('response_format', 'json');
          const res = await fetch(prov.base + '/audio/transcriptions', {
            method: 'POST', headers: { Authorization: 'Bearer ' + prov.key }, body: fd, signal: AbortSignal.timeout(60000),
          });
          const d = await res.json().catch(() => ({}));
          if (res.ok) { text = (d.text || '').trim(); break; }
          ultimoErr = new Error(`${prov.name} (${res.status}): ${d?.error?.message || 'error al transcribir'}`);
          const msj = String(d?.error?.message || '');
          if (res.status === 429 && /per day|RPD|ASPD/i.test(msj)) {
            // Límite diario: esperar no sirve. Se marca hasta cuándo y se pasa a Gemini
            const t = msj.match(/try again in\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:([\d.]+)s)?/i) || [];
            const ms = ((+t[1] || 0) * 3600 + (+t[2] || 0) * 60 + (+t[3] || 0)) * 1000 || 3600e3;
            this.groqAgotadoHasta = Date.now() + ms;
            console.log(`🎧 ${prov.name} llegó al límite diario de audios: uso Gemini por ${Math.ceil(ms / 60000)} min`);
            break;
          }
          if ((res.status !== 429 && res.status < 500) || intento === 3) break;
          const seg = Math.min(30, +(String(d?.error?.message || '').match(/try again in ([\d.]+)s/i) || [])[1] || 6 * intento);
          console.log(`🎧 ${prov.name} con límite por minuto: espero ${Math.ceil(seg)} s y reintento`);
          await new Promise(r => setTimeout(r, Math.ceil(seg) * 1000 + 500));
        }
        if (text === null && this.geminiKey()) {
          try { text = await this.transcribirConGemini(buf, mime); quien = 'Gemini'; } catch (e) { console.warn('🎧 Gemini tampoco pudo transcribir:', e.message); }
        }
        if (text === null) throw ultimoErr || new Error('No se pudo transcribir el audio');
        if (text) wa.setText(sid, row.id, text);
        console.log(`🎧 Audio transcripto con ${quien} (${row.seconds || '?'} s): ${text.slice(0, 80)}${text.length > 80 ? '…' : ''}`);
        return text || '(audio sin palabras)';
      })();
      this.transcribing.set(k, p);
      p.catch(() => {}).finally(() => setTimeout(() => this.transcribing.delete(k), 5000));
    }
    try {
      return await this.transcribing.get(k);
    } catch (e) {
      console.warn('🎧 Audio NO transcripto:', e.message);
      // Audio viejo: WhatsApp ya no lo tiene en sus servidores. Es normal; se sigue sin ese audio y sin avisar.
      const viejo = /fetch stream|status code 40[34]|410|gone|expired|not found/i.test(e.message) || (row.ts && Date.now() / 1000 - row.ts > 2 * 86400);
      if (viejo) { this.audiosPerdidos.add(k); if (strict) throw new Error('Ese audio es viejo y WhatsApp ya no lo tiene: no se puede escuchar'); return null; }
      this.lastAudioError = { error: e.message, at: Date.now() };
      if (strict) throw e;
      if (!this._lastAudioToast || Date.now() - this._lastAudioToast > 60000) {
        this._lastAudioToast = Date.now();
        this.emit('araerror', { session_id: sid, jid: row.jid, error: 'No pude transcribir un audio. ' + e.message });
      }
      return null;
    }
  }

  // Respaldo para escuchar audios: Gemini con el audio adjunto
  // Modelos de Gemini para escuchar audios: el configurado, el que funcionó la última vez y los Flash disponibles
  // (Google da de baja modelos viejos, como gemini-2.5-flash, así que no se deja uno fijo)
  async modelosAudioGemini() {
    const ver = (id) => { const m = id.match(/^gemini-(\d+(?:\.\d+)?)/); return m ? +m[1] : 0; };
    let flash = [];
    try { flash = (await this.geminiModels()).map(m => m.id).filter(id => /^gemini-[\d.]+-flash(-lite)?$|^gemini-flash(-lite)?-latest$/.test(id)).sort((a, b) => ver(b) - ver(a) || (/lite/.test(b) - /lite/.test(a))); } catch {}
    return [...new Set([process.env.GEMINI_AUDIO_MODEL, this.audioGeminiOk, ...flash, 'gemini-3.5-flash-lite', 'gemini-flash-latest'].filter(Boolean))];
  }

  async transcribirConGemini(buf, mime) {
    let ultimo;
    for (const modelo of (await this.modelosAudioGemini()).slice(0, 5)) {
      try {
        const t = await this.transcribirConGeminiModelo(buf, mime, modelo);
        if (this.audioGeminiOk !== modelo) { this.audioGeminiOk = modelo; console.log('🎧 Gemini escucha audios con', modelo); }
        return t;
      } catch (e) {
        ultimo = e;
        if (!/\((404|400|403)\)/.test(e.message)) throw e;   // modelo dado de baja o no habilitado: se prueba el siguiente
        if (this.audioGeminiOk === modelo) this.audioGeminiOk = null;
      }
    }
    throw ultimo || new Error('Gemini no tiene modelos para escuchar audios');
  }

  async transcribirConGeminiModelo(buf, mime, modelo) {
    const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
    const res = await fetch(`${base}/models/${modelo}:generateContent?key=${this.geminiKey()}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [
        { inlineData: { mimeType: String(mime || 'audio/ogg').split(';')[0], data: buf.toString('base64') } },
        { text: 'Transcribí textual este audio de WhatsApp (español de Argentina). Devolvé solo lo que se dice, sin comentarios. Si no se dice nada, devolvé vacío.' },
      ] }], generationConfig: { temperature: 0 } }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Gemini (${res.status}): ${d?.error?.message || 'error'}`);
    return (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').trim();
  }

  async testOpenAI() {
    const prov = this.audioProvider();
    if (!prov) throw new Error('Falta GROQ_API_KEY (u OPENAI_API_KEY) en Railway');
    const res = await fetch(prov.base + '/models', { headers: { Authorization: 'Bearer ' + prov.key }, signal: AbortSignal.timeout(20000) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${prov.name} (${res.status}): ${d?.error?.message || 'clave inválida'}`);
    return { ok: true, proveedor: prov.name };
  }

  // Últimos mensajes del chat en formato de la API
  async buildHistory(sid, jid, { allowAssistantLast = false } = {}) {
    const desde = q.getReinicio.get(sid, jid)?.at || 0;
    const rows = q.listMsgs.all(sid, jid, Number.MAX_SAFE_INTEGER, 30).reverse().filter(r => r.ts >= desde);
    const imageIds = new Set(rows.filter(r => r.type === 'image' && !r.from_me).slice(-3).map(r => r.id));
    const turns = [];
    for (const r of rows) {
      const role = r.from_me ? 'assistant' : 'user';
      const blocks = [];
      let t = '';
      switch (r.type) {
        case 'audio': {
          let tx = r.text;
          if (!tx && !r.from_me) tx = await this.transcribe(sid, r);
          if (tx === '(audio sin palabras)') tx = null;
          t = tx ? `[Audio] ${tx}` : '[Audio sin transcribir]';
          break;
        }
        case 'image':
          if (role === 'user' && imageIds.has(r.id)) {
            try {
              const m = await wa.downloadMedia(sid, r.id);
              const buf = fs.readFileSync(path.join(DATA_DIR, 'media', m.media_file));
              const mt = (m.media_mime || '').split(';')[0];
              if (buf.length < 4.5 * 1024 * 1024 && ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mt)) {
                blocks.push({ type: 'image', source: { type: 'base64', media_type: mt, data: buf.toString('base64') } });
              }
            } catch {}
          }
          t = r.text ? `[Foto] ${r.text}` : '[Foto]';
          break;
        case 'video': t = '[Video]' + (r.text ? ' ' + r.text : ''); break;
        case 'document': t = `[Documento: ${r.file_name || 'archivo'}]` + (r.text ? ' ' + r.text : ''); break;
        case 'sticker': t = '[Sticker]'; break;
        case 'location': t = '[Ubicación] ' + (r.text || ''); break;
        case 'contact': t = '[Contacto] ' + (r.text || ''); break;
        default: t = r.text || '';
      }
      if (t.trim()) blocks.push({ type: 'text', text: t });
      if (!blocks.length) continue;
      const last = turns[turns.length - 1];
      if (last && last.role === role) last.content.push(...blocks);
      else turns.push({ role, content: blocks });
    }
    while (turns.length && turns[0].role !== 'user') turns.shift();
    if (!turns.length || (!allowAssistantLast && turns[turns.length - 1].role !== 'user')) return null;
    return turns;
  }

  // ------------------------- IA -------------------------
  // Llama a la IA elegida y, si se quedó sin cupo, está saturada o devuelve vacío, prueba con los respaldos:
  // otros modelos Flash de Gemini (cada uno tiene su propio cupo), Claude (si hay ANTHROPIC_API_KEY) y Groq (si hay GROQ_API_KEY).
  async llamarIA(s, system, messages, tools, ultima) {
    const intentos = [/^gemini/.test(s.model) ? { tipo: 'gemini', model: s.model } : { tipo: 'claude', model: s.model }];
    if (this.geminiKey()) {
      try {
        const actual = /^gemini/.test(s.model) ? await this.resolveGemini(s.model) : '';
        const ver = (id) => { const m = id.match(/^gemini-(\d+(?:\.\d+)?)/); return m ? +m[1] : 0; };
        const flash = (await this.geminiModels()).map(m => m.id).filter(id => /^gemini-[\d.]+-flash(-lite)?(-latest)?$/.test(id) && id !== actual)
          .sort((a, b) => (/lite/.test(a) - /lite/.test(b)) || ver(b) - ver(a)).slice(0, 3);
        for (const m of flash) intentos.push({ tipo: 'gemini', model: m });
      } catch {}
    }
    if (process.env.ANTHROPIC_API_KEY && !/^claude/.test(s.model)) intentos.push({ tipo: 'claude', model: process.env.CLAUDE_RESPALDO_MODEL || 'claude-sonnet-5-5' });
    if (String(process.env.GROQ_API_KEY || '').trim()) intentos.push({ tipo: 'groq', model: process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-120b' });
    this._agotado = this._agotado || new Map();
    let ultimoError = null;
    // Primero los que tienen cupo; los marcados sin cupo van al final (por si ya se renovó o se cargó crédito)
    const libres = intentos.filter(it => !((this._agotado.get(it.tipo + ':' + it.model) || 0) > Date.now()));
    const orden = [...libres, ...intentos.filter(it => !libres.includes(it))];
    for (const [n, it] of orden.entries()) {
      const clave = it.tipo + ':' + it.model;
      try {
        let res;
        if (it.tipo === 'gemini') res = await this.callGemini(it.model, system, messages, tools, { sinLlamar: ultima });
        else if (it.tipo === 'claude') res = await this.callClaude({ model: it.model, max_tokens: 8192, system, messages: messages.map(({ _raw, ...m }) => m), tools, ...(ultima ? { tool_choice: { type: 'none' } } : {}) });
        else res = await this.callGroq(it.model, system, messages, tools, ultima);
        if (it.tipo === 'claude') res = { ...res, motivo: res.stop_reason };
        // Cortada por largo (se le fue en "pensar"): no sirve aunque traiga media herramienta
        const cortada = /max_tokens|MAX_TOKENS|length/.test(res.motivo || '') && !(res.content || []).some(b => b.type === 'text' && b.text.trim());
        const util = !cortada && (res.content || []).some(b => b.type === 'tool_use' || (b.type === 'text' && b.text.trim()));
        if (!util) { console.warn(`🤖 ${it.model} devolvió una respuesta vacía${res.motivo ? ' (' + res.motivo + ')' : ''}${n < orden.length - 1 ? ': pruebo con el respaldo' : ''}`); if (n < orden.length - 1) continue; }
        else if (it !== intentos[0]) console.log(`🤖 Respondió el respaldo ${it.model} (la IA principal no pudo)`);
        else this._agotado.delete(clave);
        return it.tipo === 'gemini' ? res : { ...res, raw: undefined };
      } catch (e) {
        ultimoError = e;
        const cupo = /\b(429|503|500|529)\b|quota|exhausted|overloaded|unavailable|rate/i.test(e.message);
        if (cupo) {
          const seg = +(e.message.match(/retry in ([\d.]+)s/i) || [])[1] || (/\b429\b|quota/i.test(e.message) ? 3600 : 60);
          this._agotado.set(clave, Date.now() + Math.min(seg, 600) * 1000);   // se vuelve a probar cada 10 min como máximo (por si se cargó crédito)
        }
        console.warn(`🤖 ${it.model} no pudo responder${n < orden.length - 1 ? ', pruebo con el respaldo' : ''}: ${e.message.split('\n')[0].slice(0, 200)}`);
      }
    }
    throw ultimoError || new Error('Ninguna IA pudo responder');
  }

  // Groq (formato OpenAI). Las fotos van como "[foto del cliente]" porque el modelo de respaldo es solo texto.
  async callGroq(model, system, messages, tools, ultima) {
    const key = String(process.env.GROQ_API_KEY || '').trim();
    const out = [{ role: 'system', content: system.map(b => b.text).join('\n\n') }];
    for (const m of messages) {
      const c = m.content || [];
      if (m.role === 'assistant') {
        const calls = c.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
        out.push({ role: 'assistant', content: c.filter(b => b.type === 'text').map(b => b.text).join('\n') || null, ...(calls.length ? { tool_calls: calls } : {}) });
      } else {
        for (const b of c) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: typeof b.content === 'string' ? b.content : JSON.stringify(b.content) });
        const txt = c.map(b => b.type === 'text' ? b.text : b.type === 'image' ? '[foto del cliente]' : '').filter(Boolean).join('\n');
        if (txt) out.push({ role: 'user', content: txt });
      }
    }
    const body = { model, messages: out, max_tokens: 8192, temperature: 0.7, ...(/gpt-oss/.test(model) ? { reasoning_effort: 'low', include_reasoning: false } : {}),
      ...(tools.length ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })), tool_choice: ultima ? 'none' : 'auto' } : {}) };
    const res = await fetch((process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1') + '/chat/completions', {
      method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Groq ${model} (${res.status}): ${d?.error?.message || 'error'}`);
    const msg = d.choices?.[0]?.message || {};
    const motivoG = d.choices?.[0]?.finish_reason;
    const content = [];
    if (msg.content) content.push({ type: 'text', text: String(msg.content).replace(/<think>[\s\S]*?<\/think>/g, '').trim() });
    for (const tc of msg.tool_calls || []) { let a = {}; try { a = JSON.parse(tc.function.arguments || '{}'); } catch {} content.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: a }); }
    return { content, stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', model, motivo: motivoG };
  }

  async callClaude(body) {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error('Falta la variable ANTHROPIC_API_KEY en Railway');
    const res = await fetch(process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `Error de la API (${res.status})`);
    return data;
  }

  geminiKey() { return String(process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, ''); }

  // Lista de modelos de Gemini disponibles para la clave (se guarda 6 horas)
  async geminiAll() {
    if (this._gm && Date.now() - this._gm.at < 6 * 3600 * 1000) return this._gm.all;
    const key = this.geminiKey();
    if (!key) throw new Error('Falta la variable GEMINI_API_KEY en Railway');
    const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
    const res = await fetch(base + '/models?pageSize=1000', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20000) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Gemini (${res.status}): ${d?.error?.message || 'clave inválida'}`);
    const all = (d.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => ({ id: m.name.replace(/^models\//, ''), nombre: m.displayName || m.name }))
      .filter(m => /^gemini-/.test(m.id));
    this._gm = { at: Date.now(), all };
    return all;
  }

  async geminiModels() {
    return (await this.geminiAll()).filter(m => !/(image|tts|audio|live|embedding|vision|robotics|computer|native)/i.test(m.id));
  }

  // Modelo de voz (TTS) más nuevo disponible, preferentemente Flash
  async geminiTtsModel() {
    if (process.env.GEMINI_TTS_MODEL) return process.env.GEMINI_TTS_MODEL;
    const list = (await this.geminiAll()).filter(m => /tts/i.test(m.id));
    const ver = (id) => { const m = id.match(/^gemini-(\d+(?:\.\d+)?)/); return m ? +m[1] : 0; };
    const sorted = list.sort((a, b) => (/flash/.test(b.id) - /flash/.test(a.id)) || ver(b.id) - ver(a.id));
    if (!sorted[0]) throw new Error('Tu clave de Gemini no tiene modelos de voz (TTS) disponibles');
    return sorted[0].id;
  }

  // Texto -> audio (WAV) con la voz de Gemini
  async speak(text, s, agente) {
    if (agente === 'lolo') s = { ...s, voiceName: s.loloVoiceName || 'Charon', voiceStyle: s.loloVoiceStyle || DEFAULTS.loloVoiceStyle };
    const key = this.geminiKey();
    if (!key) throw new Error('Falta GEMINI_API_KEY para que ARA hable');
    const model = await this.geminiTtsModel();
    const style = String(s.voiceStyle || '').trim().replace(/[:.\s]+$/, '');
    // Formato de "notas del director": el modelo lee SOLO lo que está bajo TRANSCRIPT
    const prompt = style
      ? `# AUDIO PROFILE: ${agente === 'lolo' ? 'LOLO\n## Hombre, vendedor de autos cordobés (voz masculina, tonada de Córdoba)' : 'ARA\n## Vendedora de autos'} en Córdoba, Argentina\n\n### DIRECTOR'S NOTES\nStyle: ${style}.\nOnly speak the words under TRANSCRIPT. Never read these notes aloud.\n\n### TRANSCRIPT\n${text}`
      : text;
    const body = {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: s.voiceName || 'Kore' } } } },
    };
    const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
    const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Voz Gemini ${model} (${res.status}): ${d?.error?.message || 'error'}`);
    const part = (d.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
    if (!part) throw new Error('La voz de Gemini no devolvió audio');
    const buf = Buffer.from(part.inlineData.data, 'base64');
    const mime = part.inlineData.mimeType || '';
    if (/l16|pcm/i.test(mime) || !mime) return pcmToWav(buf, +(mime.match(/rate=(\d+)/) || [])[1] || 24000);
    return buf; // wav/mp3/ogg: ffmpeg lo reconoce solo
  }

  // "gemini-auto": el Flash estable más nuevo disponible
  async resolveGemini(model) {
    if (model !== 'gemini-auto') return model;
    const list = await this.geminiModels();
    const ver = (id) => { const m = id.match(/^gemini-(\d+(?:\.\d+)?)/); return m ? +m[1] : 0; };
    const pick = (re) => list.filter(m => re.test(m.id)).sort((a, b) => ver(b.id) - ver(a.id))[0];
    const best = pick(/^gemini-\d+(\.\d+)?-flash$/) || pick(/^gemini-.*flash(?!.*lite)/) || pick(/^gemini-.*pro/) || list[0];
    if (!best) throw new Error('Tu clave de Gemini no tiene modelos disponibles');
    return best.id;
  }

  async callGemini(model, system, messages, tools, { sinLlamar = false } = {}) {
    const key = this.geminiKey();
    if (!key) throw new Error('Falta la variable GEMINI_API_KEY en Railway');
    const id = await this.resolveGemini(model);
    const names = {};
    for (const m of messages) for (const b of m.content || []) if (b.type === 'tool_use') names[b.id] = b.name;
    const contents = messages.map(m => {
      if (m._raw) return { role: 'model', parts: m._raw };
      const parts = m.content.map(b => {
        if (b.type === 'text') return { text: b.text };
        if (b.type === 'image') return { inlineData: { mimeType: b.source.media_type, data: b.source.data } };
        if (b.type === 'tool_use') return { functionCall: { name: b.name, args: b.input || {} } };
        if (b.type === 'tool_result') {
          let r; try { r = JSON.parse(b.content); } catch { r = { resultado: b.content }; }
          return { functionResponse: { name: names[b.tool_use_id] || 'herramienta', response: r } };
        }
        return null;
      }).filter(Boolean);
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });
    const body = {
      systemInstruction: { parts: [{ text: system.map(b => b.text).join('\n\n') }] },
      contents,
      tools: tools.length ? [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, parameters: t.input_schema })) }] : undefined,
      toolConfig: tools.length && sinLlamar ? { functionCallingConfig: { mode: 'NONE' } } : undefined,
      generationConfig: { maxOutputTokens: 16384, temperature: 0.7 },
    };
    const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
    const res = await fetch(`${base}/models/${encodeURIComponent(id)}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Gemini ${id} (${res.status}): ${d?.error?.message || 'error'}`);
    const cand = d.candidates?.[0];
    if (!cand) throw new Error('Gemini no respondió' + (d.promptFeedback?.blockReason ? ` (bloqueado: ${d.promptFeedback.blockReason})` : ''));
    if (cand.finishReason === 'MAX_TOKENS') console.warn(`⚠️ Gemini ${id} cortó la respuesta por largo (MAX_TOKENS)`);
    const raw = cand.content?.parts || [];
    const content = [];
    raw.forEach((p, i) => {
      if (p.functionCall) content.push({ type: 'tool_use', id: `g${Date.now()}_${i}`, name: p.functionCall.name, input: p.functionCall.args || {} });
      else if (p.text && !p.thought) content.push({ type: 'text', text: p.text });
    });
    return { content, raw, stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', model: id, motivo: cand.finishReason };
  }

  // "Cargar autos desde la charla": la IA lee los mensajes de los últimos 2 días JUNTO CON LAS FOTOS (cada foto en el
  // lugar de la charla donde llegó), arma la lista de autos del cliente y dice qué foto es de qué auto.
  //   soloOrdenar = true (automático): no crea autos nuevos, solo pone cada foto en el auto que ya existe.
  //   actualizarDatos = true (automático): además actualiza marca, año, km, precio, etc. de los autos que ya existen.
  //   sinFotos = true: lee solo el texto (más rápido y barato; no toca las fotos).
  async ordenarAutosDesdeChat(sid, jid, { soloOrdenar = false, actualizarDatos = false, sinFotos = false } = {}) {
    const desde = now() - 2 * 86400;
    const msgs = q.listMsgs.all(sid, jid, Number.MAX_SAFE_INTEGER, 200).filter(m => m.ts >= desde).reverse();
    if (!msgs.length) throw new Error('No hay mensajes de los últimos 2 días en este chat');
    const content = [], fotos = {};
    let n = 0, linea = [];
    const volcar = () => { if (linea.length) content.push({ type: 'text', text: linea.join('\n') }); linea = []; };
    for (const m of msgs) {
      const quien = m.from_me ? (m.by_bot ? 'ARA' : 'Tutu') : 'Cliente';
      if (!sinFotos && m.type === 'image' && !m.from_me && m.media_file && n < 30) {
        let buf; try { buf = fs.readFileSync(path.join(DATA_DIR, 'media', m.media_file)); } catch { continue; }
        const mime = String(m.media_mime || 'image/jpeg').split(';')[0];
        if (!/^image\/(jpeg|png|webp)$/.test(mime) || buf.length > 6 * 1024 * 1024) continue;
        const id = 'F' + (++n);
        fotos[id] = { buf, mime, msgId: m.id };
        linea.push(`Cliente: [${id}]${m.text ? ' ' + String(m.text).slice(0, 300) : ''}`);
        volcar();
        content.push({ type: 'image', source: { type: 'base64', media_type: mime, data: buf.toString('base64') } });
      } else {
        const t = m.text ? String(m.text).slice(0, 600) : m.type === 'image' ? '[foto]' : m.type === 'audio' ? '[audio sin transcribir]' : '';
        if (t) linea.push(`${quien}: ${t}`);
      }
    }
    volcar();
    if (!content.length) throw new Error('No hay mensajes de los últimos 2 días en este chat');
    const system = 'Leés una charla de WhatsApp de una concesionaria. Cada foto del cliente aparece en el lugar de la charla donde la mandó, marcada como [F1], [F2]... y seguida de la imagen. ' +
      'Tu trabajo: 1) armar la lista de los vehículos que el CLIENTE quiere vender o dejar en consignación (puede ser uno o varios; no cuentes los autos que el cliente quiere comprar ni los que le ofrece la concesionaria); ' +
      '2) decir qué fotos son de cada vehículo. Para eso MIRÁ cada imagen (marca, modelo, carrocería, color, logo, interior) y usá también el contexto de la charla (de qué auto se hablaba cuando la mandó). ' +
      'Si el cliente no dijo la marca pero el modelo la deja clara (por ejemplo Duster → Renault, Hilux → Toyota, Gol → Volkswagen), completala. Una foto va en un solo vehículo. Si una foto no es de ningún vehículo del cliente (documento, persona, captura, otra cosa) o no se puede saber, ponela en "sin_auto". No inventes datos: dejá vacío lo que no se dijo. ' +
      'Respondé SOLO un JSON, sin texto extra: {"nombre":"nombre del cliente","autos":[{"marca":"","modelo":"","version":"","anio":"","km":"solo número","color":"","precio_pedido":"solo número","moneda":"ARS o USD",' +
      '"estado_general":"","detalles":"","consignacion":"acepta | lo piensa | no quiere | vacío",' +
      '"descripcion":"para publicar en Tutu Market: todo lo que contó del estado y equipamiento (cubiertas, batería, service, único dueño, choques, pintura, GNC, papeles, extras) en frases cortas y en tercera persona, sin precio, sin nombre, sin teléfono","fotos":["F1","F3"]}],"sin_auto":["F2"]}. Ordená los autos del primero al último del que se habló.';
    const s = getSettings();
    const user = [{ role: 'user', content: [{ type: 'text', text: 'CHARLA (últimos 2 días):' }, ...content] }];
    let texto;
    if (/^gemini/.test(s.model) || (!process.env.ANTHROPIC_API_KEY && this.geminiKey())) {
      const r = await this.callGemini(/^gemini/.test(s.model) ? s.model : 'gemini-auto', [{ type: 'text', text: system }], user, []);
      texto = r.content.filter(b => b.type === 'text').map(b => b.text).join('');
    } else {
      const r = await this.callClaude({ model: s.model, max_tokens: 8000, system, messages: user });
      texto = (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    }
    const mt = String(texto || '').match(/\{[\s\S]*\}/);
    let d; try { d = JSON.parse(mt ? mt[0] : '{}'); } catch { throw new Error('La IA no devolvió datos legibles, probá de nuevo'); }
    const autos = (Array.isArray(d.autos) ? d.autos : []).filter(a => String(a.modelo || '').trim());
    if (!autos.length) throw new Error('No encontré en la charla de los últimos 2 días un auto del cliente (marca y modelo)');

    const chat = q.getChat.get(sid, jid);
    const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
    const cli = await ruthina.fotosDeCliente(jid).catch(() => ({ autos: [] }));
    const usados = new Set(), salida = [];
    for (const [i, a] of autos.entries()) {
      const clave = norm(String(a.modelo).trim().split(/\s+/)[0]);
      const cand = (cli.autos || []).filter(x => !usados.has(x.id) && norm(x.auto).includes(clave));
      const previo = cand.find(x => a.anio && norm(x.auto).includes(norm(a.anio))) || cand.pop();
      let id = previo?.id || null, accion = 'existente';
      if (!soloOrdenar) {
        const r = await ruthina.cargarAutoAStock({ stockId: id, tel: jid, nombre: d.nombre || chat?.name, marca: a.marca, modelo: a.modelo, version: a.version, anio: a.anio, km: a.km,
          precio: a.precio_pedido, estadoGeneral: a.estado_general, color: a.color, moneda: a.moneda, detalles: a.detalles, consignacion: ['acepta', 'lo piensa', 'no quiere'].includes(a.consignacion) ? a.consignacion : '', descripcion: a.descripcion });
        if (!r.ok || !r.id) { salida.push({ auto: [a.marca, a.modelo, a.anio].filter(Boolean).join(' '), error: r.error || 'Ruthina no devolvió el número del auto (¿falta MARKET_KEY?)' }); continue; }
        id = r.id; accion = r.accion;
      } else if (actualizarDatos && previo) {
        // Automático: suma los datos nuevos que dio el cliente (lo vacío no borra lo que ya estaba)
        const r = await ruthina.cargarAutoAStock({ stockId: previo.id, tel: jid, nombre: d.nombre || chat?.name, marca: a.marca, modelo: a.modelo, version: a.version, anio: a.anio, km: a.km,
          precio: a.precio_pedido, estadoGeneral: a.estado_general, color: a.color, moneda: a.moneda, detalles: a.detalles, consignacion: ['acepta', 'lo piensa', 'no quiere'].includes(a.consignacion) ? a.consignacion : '', descripcion: a.descripcion });
        if (r.ok) accion = 'actualizado';
      }
      if (!id) continue;
      usados.add(id);
      const nuevoDesc = [a.marca, a.modelo, a.version, a.anio].filter(Boolean).join(' ');
      const desc = previo && soloOrdenar && !actualizarDatos ? previo.auto : (nuevoDesc.length >= (previo?.auto || '').length ? nuevoDesc : previo.auto);
      q.setAutoChat.run(sid, jid, id, desc, Date.now() + i);       // el último del que se habló queda como auto actual
      let movidas = 0;
      for (const f of (Array.isArray(a.fotos) ? a.fotos : []).map(k => fotos[k]).filter(Boolean)) {
        const r = await ruthina.subirFotoMarket(sid, jid, f.buf, f.mime, f.msgId, { forzar: true, stockId: id }).catch(() => 'error');
        if (!/^(error|rechazada|tope|filtrada|apagado|falta_clave)/.test(String(r))) movidas++;
      }
      salida.push({ id, auto: desc, accion, fotos: movidas });
    }
    if (!soloOrdenar) {
      const u = autos[autos.length - 1];
      q.upsertLead.run({ session_id: sid, jid, nombre: d.nombre || null, interes: 'consignacion', vehiculo_interes: null, presupuesto: null,
        usado_entrega: autos.map(a => [a.marca, a.modelo, a.anio, a.km && a.km + ' km'].filter(Boolean).join(' ')).join(' / '),
        financiacion: null, notas: u.consignacion ? 'Consignación: ' + u.consignacion : null, updated_at: now() });
      this.emit('lead', { session_id: sid, jid });
    }
    return { autos: salida, sin_auto: (d.sin_auto || []).length, fotos_leidas: n };
  }

  // Automático: 3 minutos después del último mensaje de un cliente que tiene autos cargados, se leen los
  // últimos 2 días de charla y se completan los datos del auto en Ruthina / Tutu Market (km, año, marca, precio…).
  // Así no depende de que ARA se acuerde de volver a cargarlo.
  programarSyncDatos(sid, jid) {
    if (!q.autosChat.all(sid, jid).length) return;
    this._sync = this._sync || new Map();
    const k = sid + '|' + jid;
    clearTimeout(this._sync.get(k));
    this._sync.set(k, setTimeout(() => {
      this._sync.delete(k);
      this.ordenarAutosDesdeChat(sid, jid, { soloOrdenar: true, actualizarDatos: true, sinFotos: true })
        .then(r => { const a = r.autos.filter(x => x.accion === 'actualizado'); if (a.length) console.log(`🚗 Datos del auto de ${jid.split('@')[0]} actualizados desde la charla: ` + a.map(x => x.auto).join(', ')); })
        .catch(e => console.log('🚗 No se pudieron actualizar los datos del auto:', e.message));
    }, 3 * 60 * 1000));
  }

  // Automático: si un cliente con 2 o más autos manda fotos, a los 2 minutos de la última foto la IA las acomoda en el auto que corresponde
  programarOrden(sid, jid) {
    if (q.autosChat.all(sid, jid).length < 2) return;
    this._orden = this._orden || new Map();
    const k = sid + '|' + jid;
    clearTimeout(this._orden.get(k));
    this._orden.set(k, setTimeout(() => {
      this._orden.delete(k);
      this.ordenarAutosDesdeChat(sid, jid, { soloOrdenar: true })
        .then(r => console.log(`🧩 Fotos de ${jid.split('@')[0]} acomodadas por auto: ` + r.autos.map(a => `${a.auto} (${a.fotos})`).join(', ')))
        .catch(e => console.log('🧩 No se pudieron acomodar las fotos:', e.message));
    }, 2 * 60 * 1000));
  }

  // Ficha "Info lead": la IA lee TODA la charla (con fechas) y completa los campos
  async infoLeadIA(sid, jid) {
    const msgs = q.listMsgs.all(sid, jid, Number.MAX_SAFE_INTEGER, 400).reverse();
    const f = (ts) => new Intl.DateTimeFormat('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ts * 1000));
    const charla = msgs.map(m => {
      const t = m.text ? String(m.text).slice(0, 700) : m.type === 'image' ? '[foto]' : m.type === 'audio' ? '[audio sin transcribir]' : m.type === 'document' ? '[documento ' + (m.file_name || '') + ']' : '';
      return t ? `[${f(m.ts)}] ${m.from_me ? (m.by_bot ? 'ARA' : 'Vendedor') : 'Cliente'}: ${t}` : '';
    }).filter(Boolean).join('\n');
    if (!charla) throw new Error('Este chat no tiene mensajes');
    const cred = credito.creditos.deChat.all(sid, jid);
    const credTxt = cred.length ? 'CONSULTAS DE CRÉDITO HECHAS POR ARA: ' + cred.map(c => `DNI ${c.documento} (${c.rol}) -> ${c.estado}`).join('; ') : '';
    const system = 'Leés una charla de WhatsApp entre un cliente y una concesionaria (Tutu Automotores) y completás la ficha del lead. No inventes nada: si un dato no aparece, dejalo vacío. Respondé SOLO un JSON, sin texto extra, con estas claves:\n' +
      '{"nombre":"nombre del cliente","dni":"DNI del titular, solo números","dni_garante":"DNI del garante o segundo titular, solo números",' +
      '"auto_busca":"auto que busca con TODA la info que dio: marca, modelo, versión, año, km, color, presupuesto, para qué lo quiere",' +
      '"permuta":"si | no | vacío","permuta_detalle":"usado que entrega: marca, modelo, año, km, estado, precio pretendido",' +
      '"credito":"aprobado | no califica | en consulta | no consultado | vacío",' +
      '"tipo_operacion":"contado | contado_permuta | permuta_financiado | financiado_100 | contado_credito | vacío",' +
      '"observaciones":"resumen de lo charlado en orden, una línea por fecha con el formato dd/mm: qué se habló, qué se le ofreció, citas, objeciones y próximos pasos"}';
    const s = getSettings();
    const user = [{ role: 'user', content: [{ type: 'text', text: (credTxt ? credTxt + '\n\n' : '') + 'CHARLA:\n' + charla }] }];
    let texto;
    if (/^gemini/.test(s.model) || (!process.env.ANTHROPIC_API_KEY && this.geminiKey())) {
      const r = await this.callGemini(/^gemini/.test(s.model) ? s.model : 'gemini-auto', [{ type: 'text', text: system }], user, []);
      texto = r.content.filter(b => b.type === 'text').map(b => b.text).join('');
    } else {
      const r = await this.callClaude({ model: s.model, max_tokens: 8000, system, messages: user });
      texto = (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    }
    const mt = String(texto || '').match(/\{[\s\S]*\}/);
    try { return JSON.parse(mt ? mt[0] : '{}'); } catch { throw new Error('La IA no devolvió datos legibles, probá de nuevo'); }
  }

  async runAgent(ctx, history, simulate) {
    const s = getSettings();
    const system = this.buildSystem(s, ctx);
    const messages = [...history];
    const actions = [];
    const gemini = /^gemini/.test(s.model);
    const VUELTAS = 8;
    for (let i = 0; i < VUELTAS; i++) {
      const busca = s.stockEnabled || s.marketEnabled;
      const ultima = i === VUELTAS - 1;
      const tools = ctx.sinHerramientas ? [] : herramientasDe(ctx.agente, s, busca);
      // Última vuelta: no puede llamar más herramientas y tiene que contestar con lo que ya juntó (antes se quedaba muda)
      if (ultima) {
        const last = messages[messages.length - 1];
        const aviso = { type: 'text', text: '[SISTEMA] Ya no podés usar más herramientas. Escribile ahora al cliente la respuesta con lo que encontraste hasta acá.' };
        if (last?.role === 'user' && Array.isArray(last.content)) last.content = [...last.content, aviso]; else messages.push({ role: 'user', content: [aviso] });
      }
      const res = await this.llamarIA(s, system, messages, tools, ultima);
      messages.push(res.raw ? { role: 'assistant', content: res.content, _raw: res.raw } : { role: 'assistant', content: res.content });
      const uses = (res.content || []).filter(b => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) {
        const text = (res.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n\n').trim();
        if (!text) console.warn(`🔎 Respuesta vacía: modelo ${res.model || s.model}, motivo ${res.motivo || '?'}, partes ${(res.raw || res.content || []).length}, vuelta ${i + 1}: ${JSON.stringify(res.raw || res.content || []).slice(0, 300)}`);
        return { text, actions };
      }
      const results = [];
      for (const u of uses) {
        let out;
        try { out = await this.runTool(u.name, u.input || {}, ctx, simulate, s); }
        catch (e) { out = { ok: false, error: e.message }; }
        actions.push({ tool: u.name, input: u.input, result: out });
        results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out) });
      }
      messages.push({ role: 'user', content: results });
    }
    return { text: '', actions, sinRespuesta: true };
  }

  async runTool(name, input, ctx, simulate, s) {
    const { sid, jid } = ctx;
    if (name === 'agendar_cita') {
      const hora = String(input.hora || '').padStart(5, '0');
      const err = validarCita(input.fecha, hora, s);
      if (err) return { ok: false, error: err };
      if (simulate) return { ok: true, simulado: true, mensaje: 'Cita registrada (simulación, no se guardó)', ubicacion_google_maps: s.mapsUrl || undefined };
      const r = q.addCita.run({
        session_id: sid, jid, nombre: input.nombre || null, telefono: ctx.telefono || null, fecha: input.fecha, hora,
        motivo: input.motivo || 'otro', vehiculo: input.vehiculo || null, notas: input.notas || null, created_at: now(),
      });
      q.upsertLead.run({ session_id: sid, jid, nombre: input.nombre || null, interes: null, vehiculo_interes: null, presupuesto: null, usado_entrega: null, financiacion: null, notas: null, updated_at: now() });
      const cita = q.getCita.get(r.lastInsertRowid);
      this.emit('cita', { ...cita, session_name: q.getSession.get(sid)?.name });
      ruthina.marcarListo(sid, jid, 'Visita agendada', ctx.nombreWa).catch(() => {});   // lead cerrado: recién ahora pasa a Ruthina (con la cita)
      kommo.avisarDerivacion(sid, jid, { motivo: 'Visita agendada: ' + input.fecha + ' ' + input.hora, nombre: ctx.nombreWa, etiqueta: etiquetaVisita(ctx.agente, sid, jid, input.motivo), visita: true }).catch(() => {});   // señal a Kommo: lead trabajado
      return { ok: true, cita_id: cita.id, mensaje: 'Cita registrada', ubicacion_google_maps: s.mapsUrl || undefined };
    }
    if (name === 'marcar_perdido') {
      const motivo = String(input.motivo || 'Sin motivo').slice(0, 300);
      if (simulate) return { ok: true, simulado: true, mensaje: 'Lead marcado como perdido (simulación)' };
      embudo.marcarPerdido(sid, jid, motivo);
      recontacto.cerrar(sid, jid);
      const sorteo = input.sorteo ? recontacto.anotarSorteo(sid, jid, motivo) : false;
      q.upsertLead.run({ session_id: sid, jid, nombre: null, interes: null, vehiculo_interes: null, presupuesto: null, usado_entrega: null, financiacion: null, notas: 'PERDIDO: ' + motivo, updated_at: now() });
      ruthina.marcarListo(sid, jid, 'Perdido: ' + motivo, ctx.nombreWa).catch(() => {});   // lead perdido: pasa a Ruthina con el motivo
      this.emit('lead', { session_id: sid, jid });
      console.log(`📉 ${NOMBRES[ctx.agente] || 'ARA'} dio por perdido a ${ctx.nombreWa || jid.split('@')[0]}: ${motivo}${sorteo ? ' (anotado en el sorteo)' : ''}`);
      return { ok: true, mensaje: 'Lead marcado como perdido', sorteo: sorteo ? 'Quedó anotado en el sorteo de hamburguesas del 5 de cada mes' : undefined, instruccion: 'Despedite con amabilidad y no le sigas escribiendo.' };
    }
    if (name === 'calificar_credito') {
      const r = await credito.calificar(s, { documento: input.documento, sexo: input.sexo, nombre: input.nombre || ctx.nombreWa, telefono: ctx.telefono, auto: input.auto, rol: input.rol });
      if (!r.ok) return r;
      const a = credito.paraAra(r.raw);
      const ai = credito.interno(r.raw);
      if (!simulate) {
        q.upsertLead.run({ session_id: sid, jid, nombre: null, interes: 'financiacion', vehiculo_interes: input.auto || null, presupuesto: null, usado_entrega: null, financiacion: null, notas: null, updated_at: now() });
        credito.creditos.add.run({
          session_id: sid, jid, documento: r.documento, cuil: r.cuil, nombre: input.nombre || ctx.nombreWa || null, rol: input.rol === 'segundo' ? 'segundo' : 'titular',
          solicitud_id: r.raw.solicitud_id != null ? String(r.raw.solicitud_id) : null, estado: a.respuesta_final ? 'final' : 'pendiente',
          resultado: a.tiene_credito ? 'califica' : a.califica === false ? 'no_califica' : null, bancos: JSON.stringify(ai.bancos_aprobados),
          avisado: a.respuesta_final ? 1 : 0, created_at: now(), updated_at: now(),
        });
        credito.creditos.leadCredito.run(credito.textoLead(r.raw) + (input.rol === 'segundo' ? ' (2do DNI)' : ''), sid, jid);
        this.emit('credito', { session_id: sid, jid, nombre: input.nombre || ctx.nombreWa, resultado: credito.textoLead(r.raw) });
        { const L = q.getLead.get(sid, jid); if (L) ruthina.enviarClienteCompra(sid, jid, L, ctx.nombreWa).catch(() => {}); }   // la tarjeta de Ruthina se completa con DNI y crédito
        this.emit('lead', { session_id: sid, jid });
      }
      let instruccion;
      if (!a.respuesta_final) instruccion = 'Los bancos todavía están respondiendo. Decile que lo estás consultando y que le escribís en unos minutos con el resultado.';
      else if (a.tiene_credito) instruccion = `Tiene crédito aprobado. Decile "¡Felicitaciones, ${input.nombre || 'nombre del cliente'}! Tenés crédito aprobado" (sin montos ni bancos) y tratá de agendar la cita ya, siguiendo PROPONER LA VISITA (primero dos días, después mañana o tarde, después dos horarios).`;
      else if (a.califica === false) {
        const probados = simulate ? (input.rol === 'segundo' ? 2 : 1) : (db.prepare('SELECT COUNT(DISTINCT documento) AS n FROM creditos WHERE session_id = ? AND jid = ?').get(sid, jid)?.n || 1);
        instruccion = probados >= 5
          ? `Ya se probaron ${probados} DNI y ninguno calificó. Decíselo con tacto, agradecele y usá marcar_perdido con motivo "No califica".`
          : `No califica con este DNI (van ${probados} de 5). Decíselo con tacto, sin culpas, e insistí pidiéndole el DNI de otra persona (pareja, familiar, amigo) que pueda ser titular o garante; consultalo con calificar_credito con rol "segundo". Si te dice que no tiene a nadie más, usá marcar_perdido con motivo "No califica".`;
      }
      else instruccion = 'Un asesor tiene que terminar de revisar la consulta. Decile que un asesor le confirma a la brevedad y proponé una cita.';
      return { ok: true, ...a, instruccion, simulacion: simulate ? 'Consulta real hecha desde el simulador (no se avisa por WhatsApp)' : undefined };
    }
    if (name === 'buscar_stock' && Array.isArray(input.modelos) && input.modelos.length) {
      // Varios modelos en una sola llamada: se busca cada uno y se devuelve todo junto (pocos por modelo)
      const { modelos, ...resto } = input, salida = {};
      for (const m of modelos.slice(0, 12)) {
        const r = await this.runTool('buscar_stock', { ...resto, texto: String(m) }, ctx, simulate, s).catch(e => ({ ok: false, error: e.message }));
        salida[m] = r.ok ? { web: { total: r.web.total, autos: r.web.autos.slice(0, 3) }, red_tutu_match: { total: r.red_tutu_match.total, autos: r.red_tutu_match.autos.slice(0, 2) } } : { error: r.error };
      }
      return { ok: true, por_modelo: salida, orden: 'Por cada modelo mostrá primero los de "web" y después los de "red_tutu_match". Si un modelo no tiene resultados, decilo en una línea.' };
    }
    if (name === 'buscar_stock') {
      const web = s.stockEnabled && stock.getStock().autos.length ? stock.buscar(input) : { total: 0, autos: [] };
      if (web.autos?.length) {   // confirma en la web que sigan publicados (no ofrecer autos vendidos)
        const antes = web.autos.length;
        web.autos = await stock.verificar(web.autos, s.stockUrl);
        web.total = Math.max(0, web.total - (antes - web.autos.length));
      }
      let red = { total: 0, autos: [] }, redError;
      if (s.marketEnabled && ctx.agente === 'laila') {
        try { red = await market.buscarMarket(s, input, s.stockEnabled ? stock.getStock().autos : []); }
        catch (e) { redError = e.message; }
      }
      if (!web.total && !red.total && redError && !stock.getStock().autos.length) return { ok: false, error: 'El stock no está disponible ahora. Ofrecé que un asesor le pase opciones.' };
      return {
        ok: true,
        web: { total: web.total, autos: web.autos },
        red_tutu_match: { total: red.total, autos: red.autos },
        orden: 'Mostrá primero los de "web" y después los de "red_tutu_match".',
        nota: (web.total > web.autos.length || red.total > red.autos.length) ? 'Hay más resultados de los que se muestran. Afiná la búsqueda si hace falta.' : undefined,
      };
    }
    if (name === 'enviar_fotos_auto' && /^m/i.test(String(input.id))) {
      const a = await market.autoMarketPorId(s, input.id);
      if (!a) return { ok: false, error: 'No encontré ese auto en Tutu Market. Volvé a buscarlo con buscar_stock.' };
      const fotos = a.fotosReales.slice(0, s.maxPhotos);
      if (!fotos.length) return { ok: false, error: 'Ese auto de la red no tiene fotos reales todavía. Pasale el link.', link: a.link };
      const caption = `${a.nombre} ${a.anio}${a.km ? ' · ' + Number(a.km).toLocaleString('es-AR') + ' km' : ''}\n${a.link}`;
      if (simulate) return { ok: true, simulado: true, enviadas: fotos.length, fotos, caption };
      let enviadas = 0;
      for (let i = 0; i < fotos.length; i++) {
        try {
          const r = await fetch(fotos[i], { signal: AbortSignal.timeout(20000) });
          if (!r.ok) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          let mime = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
          if (!/^image\/(jpeg|png|webp)$/.test(mime)) mime = 'image/jpeg';
          await wa.sendFile(sid, jid, buf, mime, 'foto.jpg', i === 0 ? caption : undefined, { byBot: true });
          enviadas++;
        } catch (e) { console.warn('Foto market no enviada:', e.message); }
      }
      return enviadas ? { ok: true, enviadas } : { ok: false, error: 'No se pudieron descargar las fotos. Pasale el link.', link: a.link };
    }
    if (name === 'enviar_fotos_auto') {
      const a = stock.porId(input.id);
      if (!a) return { ok: false, error: 'No encontré ese auto en el stock. Volvé a buscarlo con buscar_stock.' };
      const fotos = a.fotos.slice(0, s.maxPhotos);
      if (!fotos.length) return { ok: false, error: 'Ese auto no tiene fotos publicadas. Pasale el link.', link: a.link };
      const caption = `${a.nombre}\n${a.precioTexto}${a.km != null ? ' · ' + a.km.toLocaleString('es-AR') + ' km' : ''}\n${a.link}`;
      if (simulate) return { ok: true, simulado: true, enviadas: fotos.length, fotos, caption };
      let enviadas = 0;
      for (let i = 0; i < fotos.length; i++) {
        try {
          const r = await fetch(fotos[i], { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (CRM Tutu - ARA)' } });
          if (!r.ok) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          let mime = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
          if (!/^image\/(jpeg|png|webp)$/.test(mime)) mime = 'image/jpeg';
          await wa.sendFile(sid, jid, buf, mime, 'foto.jpg', i === 0 ? caption : undefined, { byBot: true });
          enviadas++;
        } catch (e) { console.warn('Foto no enviada:', e.message); }
      }
      return enviadas ? { ok: true, enviadas } : { ok: false, error: 'No se pudieron descargar las fotos. Pasale el link.', link: a.link };
    }
    if (name === 'oferta_consignacion_enviada') {
      if (simulate) return { ok: true, simulado: true };
      q.setSeguimiento.run(sid, jid, 'consigna', now(), 'pendiente', input.nombre || ctx.nombreWa || null);
      return { ok: true, nota: `Si no responde en ${s.consignFollowMinutes} minutos, el sistema le manda el mensaje de cierre.` };
    }
    if (name === 'registrar_visita') {
      if (simulate) return { ok: true, simulado: true, mensaje: 'Visita anotada (simulación, no se guardó)' };
      const franja = /tard/i.test(input.franja || '') ? 'tarde' : /ma(ñ|n)ana/i.test(input.franja || '') ? 'mañana' : '';
      if (!franja) return { ok: false, error: 'Preguntale al cliente si viene a la mañana o a la tarde' };
      let dia = '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(input.fecha || '')) { const [a, m, d] = input.fecha.split('-'); dia = `${d}/${m}/${a} `; }
      q.upsertLead.run({ session_id: sid, jid, nombre: input.nombre || null, interes: null, vehiculo_interes: null, presupuesto: null, usado_entrega: null, financiacion: null, notas: input.notas ? String(input.notas).slice(0, 300) : null, updated_at: now() });
      db.prepare('UPDATE leads SET visita = ? WHERE session_id = ? AND jid = ?').run(`${dia}por la ${franja}`, sid, jid);
      this.emit('lead', { session_id: sid, jid });
      ruthina.marcarListo(sid, jid, 'Visita anotada', ctx.nombreWa).catch(() => {});   // lead cerrado: pasa a Ruthina (tarjeta en Visita)
      kommo.avisarDerivacion(sid, jid, { motivo: 'Visita anotada', nombre: ctx.nombreWa, etiqueta: etiquetaVisita(ctx.agente, sid, jid, input.notas), visita: true }).catch(() => {});   // señal a Kommo: lead trabajado
      return { ok: true, mensaje: 'Visita anotada', instruccion: 'Confirmale al cliente que lo esperás ' + (dia ? 'ese día ' : '') + 'por la ' + franja + ' en el Polo 52 y que un asesor lo recibe.' };
    }
    if (name === 'cancelar_cita') {
      if (simulate) return { ok: true, simulado: true };
      const n = q.cancelCitasChat.run(sid, jid).changes;
      db.prepare("UPDATE leads SET visita = NULL WHERE session_id = ? AND jid = ?").run(sid, jid);
      this.emit('citas', {});
      return { ok: true, canceladas: n };
    }
    if (name === 'cargar_consignacion') {
      if (simulate) return { ok: true, simulado: true, mensaje: 'Auto cargado (simulación, no se guardó)' };
      // ¿Es el mismo auto que venía cargando o uno nuevo? Nuevo si ARA lo dice o si el modelo es otro
      const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
      const clave = norm(String(input.modelo || '').trim().split(/\s+/)[0]);   // primera palabra del modelo: "Sportage LX" -> sportage
      const esElMismo = (auto) => !clave || norm(auto).includes(clave);
      let actual = q.autoActual.get(sid, jid);
      // Chats de antes de este cambio: si el cliente ya tiene ese mismo modelo en Ruthina, se sigue con ese
      if (!actual && input.auto_nuevo !== true) {
        const prev = await ruthina.fotosDeCliente(jid).then(d => (d.autos || []).filter(x => esElMismo(x.auto)).pop()).catch(() => null);
        if (prev) actual = { stock_id: prev.id, auto: prev.auto };
      }
      const nuevo = !actual || input.auto_nuevo === true || !esElMismo(actual.auto);
      const r = await ruthina.cargarAutoAStock({ stockId: nuevo ? null : actual.stock_id, tel: ctx.telefono, nombre: input.nombre || ctx.nombreWa, marca: input.marca, modelo: input.modelo, version: input.version, anio: input.anio, km: input.km, precio: input.precio_pedido, estadoGeneral: input.estado_general, color: input.color, moneda: input.moneda, detalles: input.detalles, consignacion: input.consignacion, descripcion: input.descripcion_publica });
      const desc = [input.marca, input.modelo, input.version, input.anio].filter(Boolean).join(' ');
      if (r.ok && r.id) q.setAutoChat.run(sid, jid, r.id, !nuevo && actual?.auto && actual.auto.length > desc.length ? actual.auto : desc, Date.now());
      if (r.ok) this.emit('tutumatch', { session_id: sid, jid, nombre: input.nombre || ctx.nombreWa, auto: [input.marca, input.modelo, input.anio].filter(Boolean).join(' '), accion: r.accion });
      if (!r.ok) return { ok: false, error: r.error, instruccion: 'No le avises nada al cliente de este error; seguí la charla y, si hace falta, derivá a un asesor para que cargue el auto.' };
      q.upsertLead.run({ session_id: sid, jid, nombre: input.nombre || null, interes: 'consignacion', vehiculo_interes: null, presupuesto: null, usado_entrega: [input.marca, input.modelo, input.version, input.anio, input.km && input.km + ' km', input.precio_pedido && 'pretende ' + input.precio_pedido + (input.moneda === 'USD' ? ' USD' : '')].filter(Boolean).join(' '), financiacion: null, notas: input.consignacion ? 'Consignación: ' + input.consignacion : null, updated_at: now() });
      this.emit('lead', { session_id: sid, jid });
      const autos = q.autosChat.all(sid, jid).map(a => a.auto);
      const faltan = [['marca', 'marca'], ['anio', 'año'], ['km', 'kilómetros'], ['precio_pedido', 'precio pretendido'], ['version', 'versión'], ['color', 'color']].filter(([k]) => !String(input[k] || '').trim()).map(([, l]) => l);
      return { ok: true, mensaje: r.accion === 'actualizado' ? 'Datos sumados al mismo auto' : 'Auto nuevo cargado para evaluación', autos_de_este_cliente: autos,
        faltan, importante: faltan.length ? `Todavía faltan: ${faltan.join(', ')}. Pedíselos de a poco y, cada vez que te dé uno, volvé a usar cargar_consignacion con TODOS los datos que ya tenés (no solo el nuevo).` : 'Ya están los datos principales.',
        instruccion: 'Las fotos que mande desde ahora van a este auto (' + desc + '). Si todavía no mandó fotos de este auto, pedile fotos del auto (frente, costados, atrás, interior y tablero). Solo fotos del vehículo.' };
    }
    if (name === 'registrar_lead') {
      if (simulate) return { ok: true, simulado: true };
      const f = (k) => (input[k] ? String(input[k]).slice(0, 500) : null);
      q.upsertLead.run({
        session_id: sid, jid, nombre: f('nombre'), interes: f('interes'), vehiculo_interes: f('vehiculo_interes'),
        presupuesto: f('presupuesto'), usado_entrega: f('usado_entrega'), financiacion: f('financiacion'), notas: f('notas'), updated_at: now(),
      });
      this.emit('lead', { session_id: sid, jid });
      const L = q.getLead.get(sid, jid);
      if (L) ruthina.enviarClienteCompra(sid, jid, L, ctx.nombreWa).catch(() => {});   // solo los compradores van a Ruthina para derivarlos a un vendedor
      return { ok: true };
    }
    if (name === 'derivar_a_humano') {
      if (!simulate && derivacion.esExterno(sid, jid)) {   // ya lo derivaste por fuera: sin avisos ni nueva derivación
        q.setBot.run({ session_id: sid, jid, paused_until: now() + Math.round(s.handoffHours * 3600), needs_human: 0, reason: String(input.motivo || '').slice(0, 300) });
        return { ok: true, instruccion: 'Este cliente ya está con un asesor de Tutu que le escribe desde su WhatsApp. Decile que su asesor lo contacta a la brevedad y no sigas la conversación.' };
      }
      if (simulate) return { ok: true, simulado: true, instruccion: 'Avisale al cliente que un asesor le escribe a la brevedad.' };
      q.setBot.run({ session_id: sid, jid, paused_until: now() + Math.round(s.handoffHours * 3600), needs_human: 1, reason: String(input.motivo || '').slice(0, 300) });
      this.emit('bot', { session_id: sid, jid, ...q.getBot.get(sid, jid), alerta: true, telefono: ctx.telefono, nombre: ctx.nombreWa });
      // Repartir la consulta a un vendedor (por turno entre los disponibles, o el mismo que ya lo atendía)
      derivacion.derivar(sid, jid, { motivo: input.motivo, por: ctx.agente || 'ara' }).catch(e => console.error('🔀 Derivación:', e.message));
      ruthina.marcarListo(sid, jid, 'Derivado a un asesor', ctx.nombreWa).catch(() => {});   // lead cerrado: pasa a Ruthina
      // Laila: etiqueta VENDE o COMPRA (Kommo manda cada uno a su embudo)
      const etiqueta = ctx.agente === 'laila' ? (['COMPRA', 'VENDE', 'CONSIGNA'].includes(input.operacion) ? input.operacion : (q.autoActual.get(sid, jid) ? 'VENDE' : 'COMPRA')) : '';
      kommo.avisarDerivacion(sid, jid, { motivo: input.motivo, nombre: ctx.nombreWa, etiqueta }).catch(() => {});   // señal a Kommo: mueve el lead a la columna de la línea
      // Y avisarle al administrador por WhatsApp (anda aunque la derivación esté en pausa)
      derivacion.avisarConsultaAdmin(sid, jid, { motivo: input.motivo, agente: ctx.agente || 'ara' }).catch(e => console.error('🙋 Aviso admin:', e.message));
      return { ok: true, instruccion: 'Avisale al cliente que un asesor de Tutu le va a escribir a la brevedad desde su WhatsApp (otro número), así lo agenda. Después de esto no sigas la conversación.' };
    }
    return { ok: false, error: 'Herramienta desconocida' };
  }

  // ------------------------- disparadores -------------------------
  matchesTest(s, jid) {
    const list = String(s.testNumbers || '').split(/[\s,;]+/).map(x => x.replace(/\D/g, '')).filter(x => x.length >= 6);
    if (!list.length) return true;
    const num = jid.split('@')[0];
    return list.some(n => num.endsWith(n.slice(-8)));
  }

  canReply(sid, jid) {
    const s = getSettings();
    if (!s.enabled) return false;
    if (privado.esPrivado(sid)) return false;   // celular protegido (ej: Adrián): los bots no trabajan ahí
    if (s.sessions?.length && !s.sessions.includes(sid) && agenteDe(sid) === 'ara') return false;
    if (!/@(s\.whatsapp\.net|lid|ig|fb)$/.test(jid)) return false; // nunca en grupos ni en comentarios (sí en DMs de Instagram/Facebook)
    if (!this.matchesTest(s, jid)) return false;
    const b = q.getBot.get(sid, jid);
    if (b && b.paused_until > now()) return !!(b.needs_human && b.paused_until !== FOREVER);   // derivado a un asesor: ARA escucha igual
    return true;
  }
  // Derivado a un asesor y todavía dentro de las horas de espera
  enDerivacion(sid, jid) {
    const b = q.getBot.get(sid, jid);
    return b && b.needs_human && b.paused_until > now() ? b : null;
  }

  // Llamado por cada mensaje nuevo (entrante o saliente)
  onMessage({ message: m }) {
    if (m && !m.from_me && m.type === 'image' && m.jid?.endsWith('@s.whatsapp.net')) this.programarOrden(m.session_id, m.jid);
    if (m && !m.from_me && m.jid?.endsWith('@s.whatsapp.net') && (m.text || m.type === 'audio')) this.programarSyncDatos(m.session_id, m.jid);
    const { session_id: sid, jid } = m;
    if (m.from_me) {
      // Lo que el bot mandó por Kommo vuelve como mensaje "propio" al celular: no es una persona
      if (!m.by_bot && kommoBot.esEco(sid, jid, m.text)) { try { db.prepare('UPDATE messages SET by_bot = 1 WHERE session_id = ? AND id = ?').run(sid, m.id); } catch {} return; }
      // Un humano escribió (desde el panel o desde el celular): ARA se corre
      if (!m.by_bot && m.ts > now() - 120) {
        const s = getSettings();
        if (s.pauseHours > 0 && /@(s\.whatsapp\.net|lid)$/.test(jid)) {
          const b = q.getBot.get(sid, jid);
          const until = now() + s.pauseHours * 3600;
          if (!b || b.needs_human || (b.paused_until < until && b.paused_until !== FOREVER)) {
            q.setBot.run({ session_id: sid, jid, paused_until: until, needs_human: 0, reason: 'Respondió una persona' });
            this.emit('bot', { session_id: sid, jid, ...q.getBot.get(sid, jid) });
          }
        }
        const k = sid + '|' + jid;
        clearTimeout(this.timers.get(k)); this.timers.delete(k);
      }
      return;
    }
    // Número de prueba: conversación nueva (o "reiniciar") → ARA arranca de cero
    {
      const s0 = getSettings();
      const lista = String(s0.resetNumbers || '').split(/[\s,;]+/).map(x => x.replace(/\D/g, '')).filter(x => x.length >= 6);
      const num = jid.split('@')[0];
      if (lista.some(n => num.endsWith(n.slice(-8)))) {
        const prev = q.prevMsg.get(sid, jid, m.id, m.ts);
        const pide = /^\s*\/?(reiniciar|reset|reinicio)\s*$/i.test(m.text || '');
        if (pide || !prev || m.ts - prev.ts >= s0.resetMinutes * 60) this.reiniciar(sid, jid, m.ts, pide ? 'pedido' : 'conversación nueva');
      }
    }
    // Respondió: se cancela el mensaje automático de cierre de la oferta de consignación
    q.setSeguimientoEstado.run('respondio', sid, jid, 'consigna');
    // Audios: transcribir para el panel aunque ARA esté apagada (si hay clave de OpenAI)
    if (m.type === 'audio' && !m.text && this.openaiKey()) this.transcribe(sid, m);
    if (m.ts < now() - 600) return;          // mensajes viejos que llegan al reconectar
    // Línea atendida por Kommo: el bot contesta solo cuando el mensaje viene del Salesbot (no por WhatsApp Web)
    // Línea de Kommo: con el celular andando en el ARM contesta por acá; si está caído, solo lo que viene del Salesbot
    if (!m.viaKommo && (kommoBot.porKommo(sid) || kommoBot.yaAtendido(sid, jid, m.ts))) return;
    if (!this.canReply(sid, jid)) return;
    const bh = q.getBot.get(sid, jid);
    if (bh?.needs_human && bh.paused_until <= now() && !derivacion.esExterno(sid, jid)) {
      const key = sid + '|' + jid + '|' + bh.paused_until;
      this._avisados = this._avisados || new Set();
      if (!this._avisados.has(key)) {
        this._avisados.add(key);
        const chat = q.getChat.get(sid, jid);
        this.emit('bot', { session_id: sid, jid, ...bh, alerta: true, sigueEsperando: true, telefono: '+' + jid.split('@')[0], nombre: chat?.name });
        console.log(`🙋 ${chat?.name || jid.split('@')[0]} sigue esperando un asesor: nadie respondió en ${getSettings().handoffHours} h, ARA retoma la charla`);
      }
    }
    const k = sid + '|' + jid;
    clearTimeout(this.timers.get(k));
    this.timers.set(k, setTimeout(() => { this.timers.delete(k); this.respond(sid, jid); }, getSettings().delaySec * 1000));
  }

  async respond(sid, jid) {
    const k = sid + '|' + jid;
    if (this.running.has(k)) { this.pending.add(k); return; }
    this.running.add(k);
    try {
      if (!this.canReply(sid, jid)) return;
      const notas = this.notas?.get(k) || [];
      this.notas?.delete(k);
      const history = await this.buildHistory(sid, jid, { allowAssistantLast: notas.length > 0 });
      if (!history) return;
      if (notas.length) {
        const last = history[history.length - 1];
        const block = { type: 'text', text: notas.join('\n') };
        if (last.role === 'user') last.content.push(block); else history.push({ role: 'user', content: [block] });
      }
      const chat = q.getChat.get(sid, jid);
      const s0 = getSettings();
      const recientes = q.listMsgs.all(sid, jid, Number.MAX_SAFE_INTEGER, 30);
      const ultimo = recientes.find(r => !r.from_me);
      // Cuánto hace que el cliente espera respuesta (desde su primer mensaje sin contestar)
      let esperaDesde = null;
      for (const r of recientes) { if (r.from_me) break; esperaDesde = r.ts; }
      const demoraMin = esperaDesde ? Math.max(0, Math.round((Date.now() / 1000 - esperaDesde) / 60)) : 0;
      const voz = !!(s0.voiceReplies && ultimo?.type === 'audio' && this.geminiKey() && !kommoBot.enCurso(sid, jid));   // por Kommo solo va texto
      const deriv = this.enDerivacion(sid, jid);
      const ctx = { sid, jid, voz, demoraMin, agente: agenteDe(sid), telefono: '+' + jid.split('@')[0], nombreWa: chat?.name || q.getContact.get(sid, jid)?.name,
        derivado: deriv ? { motivo: deriv.reason || 'sin detalle', recordado: !!deriv.recordado } : null };
      await wa.typing(sid, jid, true, voz ? 'recording' : 'composing');
      let { text, actions } = await this.runAgent(ctx, history, false);
      // Mandó fotos y el modelo no contestó (o eligió silencio): se reintenta avisándole, y si sigue mudo, sin las imágenes
      if ((!text || text.includes('[SILENCIO]')) && !deriv && ultimo?.type === 'image' && ultimo.ts > now() - 1800) {
        const nota = { type: 'text', text: '[Nota del sistema: el cliente te acaba de mandar fotos. Respondele: confirmá que las recibiste y seguí con el próximo paso. No respondas [SILENCIO].]' };
        const conNota = history.map(h => ({ ...h, content: [...h.content] }));
        const last = conNota[conNota.length - 1];
        if (last.role === 'user') last.content.push(nota); else conNota.push({ role: 'user', content: [nota] });
        let r2 = await this.runAgent(ctx, conNota, false).catch(e => { console.warn('📷 Reintento tras fotos:', e.message); return { text: '', actions: [] }; });
        if (!r2.text || r2.text.includes('[SILENCIO]')) {
          const sinImg = conNota.map(h => ({ ...h, content: h.content.map(b => b.type === 'image' ? { type: 'text', text: '[foto del cliente]' } : b) }));
          r2 = await this.runAgent(ctx, sinImg, false).catch(e => { console.warn('📷 Reintento sin imágenes:', e.message); return { text: '', actions: [] }; });
        }
        console.log(`📷 ${ctx.nombreWa || jid.split('@')[0]} mandó fotos y no hubo respuesta: reintento ${r2.text && !r2.text.includes('[SILENCIO]') ? 'OK' : 'sin éxito'}`);
        text = r2.text; actions = [...actions, ...(r2.actions || [])];
      }
      text = completarLinks(text);
      // Derivado: si le recordó que ya lo pasó con un asesor, no se lo vuelve a decir (una sola vez por derivación)
      if (deriv && /\[RECORDATORIO\]/i.test(text || '')) {
        text = text.replace(/\[RECORDATORIO\]\s*/gi, '').trim();
        if (deriv.recordado) text = '[SILENCIO]';
        else { q.setRecordado.run(sid, jid); console.log(`🙋 ARA le recordó a ${ctx.nombreWa || jid.split('@')[0]} que ya está derivado con un asesor`); }
      }
      if (actions.length) this.emit('actions', { session_id: sid, jid, actions });
      // Si mientras pensaba escribió una persona, no mandamos nada
      const b = q.getBot.get(sid, jid);
      const humanTookOver = b && b.paused_until > now() && b.reason === 'Respondió una persona';
      if (!text && !humanTookOver) {
        // No debería pasar (la última vuelta la obliga a escribir), pero si pasa se avisa en el panel en vez de quedar mudo
        console.warn(`⚠️ ARA no generó respuesta para ${jid.split('@')[0]} (${actions.length} herramienta(s) usadas)`);
        this.emit('araerror', { session_id: sid, jid, error: 'ARA no pudo armar una respuesta para el último mensaje. Contestale vos; ARA lo vuelve a intentar con el próximo mensaje del cliente.' });
      }
      if (!text || text.includes('[SILENCIO]') || humanTookOver) { await wa.typing(sid, jid, false); return; }
      if (voz) {
        const { hablado, links } = splitVoice(text);
        try {
          await wa.typing(sid, jid, true, 'recording');
          const audio = await this.speak(hablado, s0, agenteDe(sid));
          await wa.sendVoice(sid, jid, audio, { byBot: true });
          console.log(`🗣️ ARA respondió con audio (${hablado.length} caracteres)`);
          for (const l of links) await wa.sendText(sid, jid, l, { byBot: true });
          await wa.typing(sid, jid, false);
          await this.quizasUbicacion(sid, jid, text, actions, s0);
          return;
        } catch (e) {
          console.warn('🗣️ No se pudo generar el audio, respondo por texto:', e.message);
          this.emit('araerror', { session_id: sid, jid, error: 'No pude responder con audio (mandé texto). ' + e.message });
        }
      }
      const parts = splitMessages(text.replace(/^LINK:\s*/gim, ''));
      for (let i = 0; i < parts.length; i++) {
        await wa.typing(sid, jid, true);
        await sleep(Math.min(4500, 900 + parts[i].length * 22));
        await wa.sendText(sid, jid, parts[i], { byBot: true });
      }
      await wa.typing(sid, jid, false);
      await this.quizasUbicacion(sid, jid, text, actions, s0);
    } catch (e) {
      console.error('ARA:', e);
      await wa.typing(sid, jid, false);
      this.emit('araerror', { session_id: sid, jid, error: e.message });
    } finally {
      this.running.delete(k);
      if (this.pending.delete(k)) this.respond(sid, jid);
    }
  }

  // UBICACIÓN: cuando la visita queda confirmada con agendar_cita (o el cliente pregunta dónde queda / si le queda lejos),
  // se le manda el pin de WhatsApp (si hay coordenadas) y el link de Google Maps. Una vez cada 3 días por chat,
  // salvo que el cliente la pida de nuevo.
  async quizasUbicacion(sid, jid, text, actions = [], s = getSettings()) {
    try {
      if (!s.ubicacionAuto || !s.mapsUrl) return;
      const t = String(text || '');
      const ult = db.prepare('SELECT text FROM messages WHERE session_id = ? AND jid = ? AND from_me = 0 ORDER BY ts DESC LIMIT 1').get(sid, jid)?.text || '';
      const pidio = /(d[oó]nde (est[aá]n|queda|es|los encuentro)|ubicaci[oó]n|direcci[oó]n|c[oó]mo (llego|llegar)|queda (muy )?(lejos|cerca)|me queda lejos|est[aá]n lejos|qu[eé] zona|por d[oó]nde (es|queda))/i.test(ult);
      // Solo con la cita confirmada (agendar_cita) o si el cliente pregunta dónde queda: no a quien todavía no confirmó día y hora
      const herr = (actions || []).some(a => (a?.tool || a?.name || a) === 'agendar_cita' && !(a?.result && (a.result.error || a.result.ok === false)));
      if (!pidio && !herr) return;
      const key = 'ubic:' + sid + '|' + jid;
      const ya = +(q.getSetting.get(key)?.value || 0);
      if (!pidio && !herr && Date.now() - ya < 3 * 86400 * 1000) return;
      q.setSetting.run(key, String(Date.now()));
      await sleep(1200);
      if (s.ubicLat && s.ubicLng && wa.sendLocation) {
        try { await wa.sendLocation(sid, jid, { lat: +s.ubicLat, lng: +s.ubicLng, nombre: 'Tutu Automotores', direccion: s.ubicReferencia || 'Polo 52, Autopista Córdoba–Rosario' }, { byBot: true }); } catch {}
      }
      if (!t.includes(s.mapsUrl)) await wa.sendText(sid, jid, `📍 Te dejo la ubicación: ${s.ubicReferencia || 'Polo 52, Autopista Córdoba–Rosario'}.\nCómo llegar: ${s.mapsUrl}${s.ubicIndicaciones ? '\n\n🚧 ' + s.ubicIndicaciones : ''}`, { byBot: true });
      console.log(`📍 ARA le mandó la ubicación a ${jid.split('@')[0]}${pidio ? ' (la pidió)' : ''}`);
    } catch (e) { console.warn('📍 Ubicación:', e.message); }
  }

  // Borra todo lo que ARA sabe de este chat y la hace arrancar de cero desde el mensaje "desde"
  // Botón "Invocar bot": un vendedor llama a ARA, Laila o Lolo a un chat que no atienden (por ejemplo en su celular)
  // para que lea la charla y mande UN mensaje de recontacto. Si el cliente contesta, lo sigue el vendedor.
  async invocar(sid, jid, agente) {
    if (!['ara', 'laila', 'lolo'].includes(agente)) throw new Error('Elegí ARA, Laila o Lolo');
    if (!/@(s\.whatsapp\.net|lid)$/.test(jid)) throw new Error('Solo se puede en chats individuales de WhatsApp');
    const ses = wa.list().find(x => x.id === sid);
    if (ses && ses.status !== 'open') throw new Error('El celular está desconectado del ARM: volvé a vincularlo y probá de nuevo');
    const s = getSettings();
    const nombre = NOMBRES[agente];
    let history = await this.buildHistory(sid, jid, { allowAssistantLast: true });
    if (!history?.length) throw new Error('El chat no tiene mensajes para leer');
    const nota = { type: 'text', text: `[Nota del sistema: un vendedor de Tutu te invocó para hacer un RECONTACTO en este chat, que normalmente atiende una persona (los mensajes "tuyos" de la charla los escribió el vendedor). Leé toda la conversación y escribile al cliente UN solo mensaje corto y natural para retomar donde quedó: si quedó algo pendiente (un dato, una respuesta, una visita, una decisión), retomalo; si no, preguntale con amabilidad si sigue interesado y en qué lo podemos ayudar. Presentate en una frase como ${nombre} de ${agente === 'laila' ? 'Tutu Match' : 'Tutu Automotores'}. No uses herramientas, no agendes ni derives, no inventes precios ni condiciones y no menciones esta nota. Escribí solo el mensaje para el cliente.]` };
    history = history.map(h => ({ ...h, content: [...h.content] }));
    const last = history[history.length - 1];
    if (last.role === 'user') last.content.push(nota); else history.push({ role: 'user', content: [nota] });
    const chat = q.getChat.get(sid, jid);
    const ctx = { sid, jid, voz: false, agente, sinHerramientas: true, telefono: '+' + jid.split('@')[0], nombreWa: chat?.name || q.getContact.get(sid, jid)?.name, derivado: null };
    await wa.typing(sid, jid, true, 'composing').catch(() => {});
    let { text } = await this.runAgent(ctx, history, false);
    await wa.typing(sid, jid, false).catch(() => {});
    text = completarLinks(String(text || '').replace(/\[(SILENCIO|RECORDATORIO)\]/g, '').trim());
    if (!text) throw new Error(`${nombre} no pudo armar el mensaje, probá de nuevo en un momento`);
    await wa.sendText(sid, jid, text, { byBot: true });
    // Si en este chat el bot suele contestar solo, se pausa: el que sigue es el vendedor
    if (this.canReply(sid, jid)) {
      q.setBot.run({ session_id: sid, jid, paused_until: Math.floor(Date.now() / 1000) + 30 * 86400, needs_human: 0, reason: `Recontacto de ${nombre}: sigue el vendedor` });
      this.emit('bot', { session_id: sid, jid, ...q.getBot.get(sid, jid) });
    }
    console.log(`📣 ${nombre} invocado/a para recontactar a ${ctx.nombreWa || jid.split('@')[0]}`);
    return { ok: true, agente: nombre, texto: text };
  }

  // Botón "Retomar": el bot quedó sin contestar (por lo que sea) y se le pide que siga la charla donde quedó
  async retomar(sid, jid) {
    const s = getSettings();
    const quien = nombreAg(sid);
    if (!s.enabled) throw new Error(`${quien} está apagado/a (interruptor general en la configuración)`);
    if (!/@(s\.whatsapp\.net|lid|ig|fb)$/.test(jid)) throw new Error('Solo se puede retomar en chats individuales');
    if (agenteDe(sid) === 'ara' && s.sessions?.length && !s.sessions.includes(sid)) throw new Error('ARA no trabaja en este celular');
    if (!this.matchesTest(s, jid)) throw new Error('Está en modo prueba y este número no está en la lista de prueba');
    if (!/@(ig|fb)$/.test(jid) && !kommoBot.enCurso(sid, jid)) {
      const ses = wa.list().find(x => x.id === sid);
      if (ses && ses.status !== 'open') throw new Error('El celular está desconectado del ARM: volvé a vincularlo y probá de nuevo');
    }
    q.setBot.run({ session_id: sid, jid, paused_until: 0, needs_human: 0, reason: 'Retomado desde el panel' });
    this.emit('bot', { session_id: sid, jid, ...q.getBot.get(sid, jid) });
    const k = sid + '|' + jid;
    this.notas = this.notas || new Map();
    this.notas.set(k, [...(this.notas.get(k) || []), '[Nota del sistema: un asesor tocó "Retomar" porque la conversación quedó sin respuesta. Leé toda la charla y seguí exactamente donde quedó: si el cliente preguntó, pidió o mandó algo (texto, audio o fotos) que no contestaste, respondelo ahora; si vos estabas esperando un dato, pedíselo de nuevo con naturalidad y seguí con el próximo paso. No te vuelvas a presentar, no repitas lo que ya dijiste y no menciones esta nota.]']);
    clearTimeout(this.timers.get(k)); this.timers.delete(k);
    console.log(`▶️ ${quien} retoma la charla con ${jid.split('@')[0]} (botón Retomar)`);
    await this.respond(sid, jid);
    return { ok: true, agente: quien };
  }

  reiniciar(sid, jid, desde, motivo) {
    q.setReinicio.run(sid, jid, desde || now());
    q.delLead.run(sid, jid);
    q.delSeguimientos.run(sid, jid);
    q.delBot.run(sid, jid);
    q.delAutosChat.run(sid, jid);         // el próximo auto que pase se carga como uno nuevo (los anteriores quedan en Ruthina)
    q.cancelCitasChat.run(sid, jid);
    console.log(`🔄 Conversación reiniciada (${motivo}) con ${jid.split('@')[0]}: ARA arranca de cero`);
    this.emit('bot', { session_id: sid, jid, paused_until: 0, needs_human: 0 });
    this.emit('reinicio', { session_id: sid, jid, motivo });
  }

  // Si el cliente no responde la oferta de consignación, mensaje de cierre a la hora
  startFollowups() {
    const tick = async () => {
      const s = getSettings();
      if (!s.marketEnabled || !s.enabled) return;
      for (const f of q.seguimientosVencidos.all('consigna', now() - s.consignFollowMinutes * 60)) {
        q.setSeguimientoEstado.run('enviado', f.session_id, f.jid, 'consigna');
        if (f.at < now() - 24 * 3600) continue;                 // muy viejo: no se manda
        const b = q.getBot.get(f.session_id, f.jid);
        if (b && b.paused_until > now()) continue;              // lo está atendiendo una persona
        if (wa.sessions.get(f.session_id)?.status !== 'open') { q.setSeguimientoForzar.run('pendiente', f.session_id, f.jid, 'consigna'); continue; }
        const nombre = (f.nombre || q.getLead.get(f.session_id, f.jid)?.nombre || q.getChat.get(f.session_id, f.jid)?.name || '').split(' ')[0];
        const texto = String(s.consignFollowText || DEFAULTS.consignFollowText).replace(/\{nombre\}/g, nombre).replace(/¡Genial, !/g, '¡Genial!');
        try {
          await wa.sendText(f.session_id, f.jid, texto, { byBot: true });
          console.log(`⏰ Cierre de consignación enviado a ${nombre || f.jid}`);
        } catch (e) { q.setSeguimientoForzar.run('pendiente', f.session_id, f.jid, 'consigna'); console.warn('Cierre de consignación:', e.message); }
      }
    };
    setInterval(() => tick().catch(() => {}), 60 * 1000);
    // tener la cantidad de autos del Market a mano para el prompt
    const cargar = () => market.autosMarket(getSettings()).catch(() => {});
    setTimeout(cargar, 4000); setInterval(cargar, 30 * 60 * 1000);
  }

  // Recordatorio por WhatsApp X horas antes de cada cita
  startReminders() {
    const tick = async () => {
      const s = getSettings();
      if (!s.reminderEnabled) return;
      const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
      const manana = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() + 48 * 3600 * 1000));
      for (const c of q.citasParaRecordar.all(hoy, manana)) {
        const cuando = Date.parse(`${c.fecha}T${String(c.hora).padStart(5, '0')}:00-03:00`);
        if (isNaN(cuando)) continue;
        const faltan = cuando - Date.now();
        const ventana = s.reminderHours * 3600 * 1000;
        if (faltan > ventana) continue;                       // todavía no
        if (faltan <= 0) { q.setRecordatorio.run(-1, c.id); continue; }       // ya pasó
        if (c.created_at * 1000 > cuando - ventana) { q.setRecordatorio.run(-1, c.id); continue; } // se agendó hace un rato: no hace falta
        const sess = wa.sessions.get(c.session_id);
        if (sess?.status !== 'open') continue;                // se reintenta cuando vuelva a conectarse
        const nombre = (c.nombre || q.getChat.get(c.session_id, c.jid)?.name || '').split(' ')[0];
        const texto = String(s.reminderText || DEFAULTS.reminderText)
          .replace(/\{nombre\}/g, nombre).replace(/\{hora\}/g, c.hora).replace(/\{mapa\}/g, s.mapsUrl || '')
          .replace(/\{dia\}/g, new Date(`${c.fecha}T12:00:00-03:00`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }))
          .replace(/\{cuando\}/g, (() => { const hoyD = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); const man = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() + 86400000)); return c.fecha === hoyD ? 'hoy' : c.fecha === man ? 'mañana' : 'el ' + new Date(`${c.fecha}T12:00:00-03:00`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', timeZone: TZ }); })())
          .replace(/\{motivo\}/g, c.motivo || '').replace(/\{vehiculo\}/g, c.vehiculo || '')
          .replace(/¡Hola !/g, '¡Hola!').replace(/\n*📍 Cómo llegar: *\n/g, '\n').trim();
        try {
          q.setRecordatorio.run(1, c.id);
          await wa.sendText(c.session_id, c.jid, texto, { byBot: true });
          console.log(`🔔 Recordatorio enviado: cita #${c.id} (${c.nombre || c.telefono}) ${c.fecha} ${c.hora}`);
          this.emit('recordatorio', { ...c, session_name: q.getSession.get(c.session_id)?.name });
          this.emit('citas', {});
        } catch (e) {
          q.setRecordatorio.run(0, c.id);
          console.warn('🔔 No se pudo mandar el recordatorio:', e.message);
        }
      }
    };
    setTimeout(() => tick().catch(() => {}), 5000);
    setInterval(() => tick().catch(() => {}), 60 * 1000);
  }

  // Revisa las consultas de crédito que quedaron pendientes y avisa al cliente cuando llega el resultado
  startCreditPoller() {
    this.notas = this.notas || new Map();
    const tick = async () => {
      const s = getSettings();
      if (!credito.ruthinaConfig(s).listo) return;
      for (const c of credito.creditos.pendientes.all(now() - 20 * 60)) {
        try {
          const r = await credito.consultarSolicitud(s, c.solicitud_id);
          const a = credito.interno(r);
          const vencido = c.created_at < now() - 12 * 60;
          if (!a.respuesta_final && !vencido) continue;
          const resultado = a.tiene_credito ? 'califica' : a.califica === false ? 'no_califica' : null;
          credito.creditos.upd.run({ id: c.id, estado: 'final', resultado, bancos: JSON.stringify(a.bancos_aprobados), avisado: 1, updated_at: now() });
          credito.creditos.leadCredito.run(credito.textoLead(r) + (c.rol === 'segundo' ? ' (2do DNI)' : ''), c.session_id, c.jid);
          this.emit('credito', { session_id: c.session_id, jid: c.jid, nombre: c.nombre, resultado: credito.textoLead(r) });
          this.emit('lead', { session_id: c.session_id, jid: c.jid });
          { const L = q.getLead.get(c.session_id, c.jid); if (L) ruthina.enviarClienteCompra(c.session_id, c.jid, L, q.getChat.get(c.session_id, c.jid)?.name).catch(() => {}); }   // llegó el resultado final: se completa la tarjeta
          const resumen = resultado === 'califica' ? 'TIENE crédito aprobado (decile "¡Felicitaciones, [nombre]! Tenés crédito aprobado", sin montos ni bancos, y tratá de agendar la cita ya)'
            : resultado === 'no_califica' ? (() => { const n = db.prepare('SELECT COUNT(DISTINCT documento) AS n FROM creditos WHERE session_id = ? AND jid = ?').get(c.session_id, c.jid)?.n || 1; return n >= 5 ? `NO califica (ya van ${n} DNI sin calificar: usá marcar_perdido con motivo "No califica")` : `NO califica (van ${n} de 5 DNI: pedile con tacto el DNI de otra persona)`; })()
            : 'quedó para que la termine de revisar un asesor';
          const k = c.session_id + '|' + c.jid;
          this.notas.set(k, [...(this.notas.get(k) || []), `[Aviso del sistema, no lo escribió el cliente] Llegó el resultado de la consulta de crédito del DNI terminado en ${String(c.documento).slice(-3)} (${c.nombre || 'titular'}): ${resumen}. Escribile al cliente ahora para contarle, siguiendo las reglas de CRÉDITO.`]);
          this.respond(c.session_id, c.jid);
        } catch (e) { console.warn('Crédito (seguimiento):', e.message); }
      }
    };
    setInterval(() => tick().catch(() => {}), 20 * 1000);
  }

  // Simulador del panel: misma ARA, sin WhatsApp y sin guardar nada
  async simulate(conversation, { voz = false, agente = 'ara' } = {}) {
    const turns = [];
    for (const m of conversation || []) {
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const text = String(m.text || '').trim();
      if (!text) continue;
      const last = turns[turns.length - 1];
      if (last && last.role === role) last.content.push({ type: 'text', text });
      else turns.push({ role, content: [{ type: 'text', text }] });
    }
    while (turns.length && turns[0].role !== 'user') turns.shift();
    if (!turns.length || turns.at(-1).role !== 'user') throw new Error('Escribí un mensaje como cliente');
    let { text, actions } = await this.runAgent({ sid: 'sim', jid: 'sim', voz, agente: ['laila', 'lolo'].includes(agente) ? agente : 'ara', telefono: '+5493510000000', nombreWa: 'Cliente de prueba' }, turns, true);
    text = completarLinks(text);
    const silent = !text || text.includes('[SILENCIO]');
    if (!silent && voz) {
      const { hablado, links } = splitVoice(text);
      let audio = null, audioError = null;
      try { audio = 'data:audio/mpeg;base64,' + (await toMp3(await this.speak(hablado, getSettings(), agente))).toString('base64'); }
      catch (e) { audioError = e.message; }
      return { replies: [hablado, ...links], audio, audioError, silent, actions };
    }
    return { replies: silent ? [] : splitMessages(text.replace(/^LINK:\s*/gim, '')), silent, actions };
  }

  setChat(sid, jid, action) {
    if (action === 'resume') q.setBot.run({ session_id: sid, jid, paused_until: 0, needs_human: 0, reason: null });
    else q.setBot.run({ session_id: sid, jid, paused_until: FOREVER, needs_human: 0, reason: 'Pausada a mano' });
    const st = { session_id: sid, jid, ...q.getBot.get(sid, jid) };
    this.emit('bot', st);
    return st;
  }
}

function habilidadesTexto(skills) {
  const on = (skills || []).filter(x => x.enabled && x.texto?.trim());
  if (!on.length) return '';
  return '=== HABILIDADES DE VENTA (aplicalas en cada conversación) ===\n\n'
    + on.map(x => `### ${x.nombre}\n${x.texto.trim()}`).join('\n\n') + '\n\n';
}

// Si la IA corta el link de Tutu Market (p. ej. "https://tutu-market-bytut"), lo completa con el link bien escrito
export function completarLinks(text) {
  if (!text) return text;
  const base = String(getSettings().marketUrl || 'https://tutu-market-bytutumatch.up.railway.app').replace(/\/+$/, '');
  const limpio = (u) => u.replace(/^https?:\/\//i, '').toLowerCase();
  return String(text).replace(/(?:https?:\/\/)?tutu-market[^\s)\]>"']*/gi, (u) => {
    const sinFin = u.replace(/[.,;:!?…]+$/, ''), fin = u.slice(sinFin.length);
    if (limpio(sinFin).startsWith(limpio(base) + '/')) return 'https://' + limpio(base).split('/')[0] + sinFin.replace(/^https?:\/\/[^/]+/i, '') + fin;  // link completo (con ?auto=...)
    return base + '/' + fin;                                   // cortado o mal escrito: va el link del market
  });
}

// Separa lo que se dice en voz alta de los links (que van escritos)
function splitVoice(text) {
  const links = [];
  const lines = text.replace(/\*\*?|#+\s*/g, '').split('\n').filter(l => {
    const m = l.match(/^\s*LINK:\s*(.+)$/i);
    if (m) { links.push(m[1].trim()); return false; }
    return true;
  });
  let hablado = lines.join(' ').replace(/https?:\/\/\S+/g, (u) => { links.push(u); return ''; }).replace(/\s+/g, ' ').trim();
  if (!hablado) hablado = 'Te paso la info por acá.';
  return { hablado: hablado.slice(0, 1500), links: [...new Set(links)] };
}

function splitMessages(text) {
  const clean = text.replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/^#+\s*/gm, '').trim();
  let parts = clean.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  if (parts.length > 3) parts = [parts[0], parts[1], parts.slice(2).join('\n\n')];
  return parts;
}

// Derivaciones anteriores a este cambio quedaban pausadas para siempre: ahora vencen (ARA retoma si el cliente escribe)
try { db.prepare(`UPDATE chat_bot SET paused_until = ? WHERE needs_human = 1 AND paused_until >= ?`).run(Math.floor(Date.now() / 1000), FOREVER); } catch {}

// Sincroniza el stock de la web cada X minutos
export function startStockSync() {
  const tick = async () => {
    const s = getSettings();
    if (!s.stockEnabled) return;
    const c = stock.getStock();
    const last = Math.max(c.updatedAt || 0, c.errorAt || 0);
    if (Date.now() - last > s.stockMinutes * 60 * 1000 || c.source !== s.stockUrl.replace(/\/+$/, '')) {
      const r = await stock.refresh(s.stockUrl);
      console.log(r.error ? `Stock: error (${r.error})` : `Stock: ${r.autos.length} autos cargados`);
    }
  };
  setTimeout(tick, 3000);
  setInterval(tick, 60 * 1000);
}

export default new Ara();
