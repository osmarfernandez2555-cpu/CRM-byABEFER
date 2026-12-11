// Qué agente de IA atiende cada celular:
//  - LAILA: asesora exclusiva de Tutu Match (compra y venta por la red Tutu Match / Tutu Market).
//  - LOLO:  asesor 100% de CONSIGNAS (convence al cliente de dejar su auto en consignación en Tutu).
//  - ARA:   asesora virtual de Tutu Automotores (solo compradores, stock de la web).
// Lolo atiende los celulares elegidos para él; si no se eligió ninguno, el del número loloNumero (3517673090).
// Laila atiende los celulares elegidos en la configuración; si no se eligió ninguno, el celular de Tutu Match
// (número tutuMatchNumero, por defecto 3512485401). Todos los demás, ARA.
import { q } from './db.js';

export const TUTU_MATCH_NUMERO = '3512485401';
export const LOLO_NUMERO = '3517673090';
const digitos = (t) => String(t || '').replace(/\D/g, '');

function cfg() { try { return JSON.parse(q.getSetting.get('ara')?.value || '{}'); } catch { return {}; } }

export function agenteDe(sid) {
  const c = cfg();
  if (c.loloEnabled !== false) {
    const ll = Array.isArray(c.loloSessions) ? c.loloSessions : [];
    if (ll.length ? ll.includes(sid) : (() => { const n = digitos(c.loloNumero || LOLO_NUMERO).slice(-10); const tel = digitos(q.getSession.get(sid)?.phone); return n && tel.endsWith(n); })()) return 'lolo';
  }
  const lista = Array.isArray(c.lailaSessions) ? c.lailaSessions : [];
  if (c.lailaEnabled === false) return 'ara';
  if (lista.length) return lista.includes(sid) ? 'laila' : 'ara';
  const n = digitos(c.tutuMatchNumero || TUTU_MATCH_NUMERO).slice(-10);
  const tel = digitos(q.getSession.get(sid)?.phone);
  return n && tel.endsWith(n) ? 'laila' : 'ara';
}
export const NOMBRES = { ara: 'ARA', laila: 'Laila', lolo: 'Lolo' };
export const nombreAgente = (sid) => NOMBRES[agenteDe(sid)] || 'ARA';

// ¿En este celular atiende un agente de IA (ARA o Laila)? Si ARA no tiene celulares elegidos, atiende en todos.
export function esDeBot(sid) {
  if (agenteDe(sid) !== 'ara') return true;
  const lista = Array.isArray(cfg().sessions) ? cfg().sessions : [];
  return !lista.length || lista.includes(sid);
}
// Origen del lead según el agente que lo atendió
export const origenAgente = (sid) => (agenteDe(sid) === 'ara' ? 'ara' : 'tutumatch');
