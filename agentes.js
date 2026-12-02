// Qué agente de IA atiende cada celular:
//  - LAILA: asesora exclusiva de Tutu Match (compra y venta por la red Tutu Match / Tutu Market).
//  - ARA:   asesora virtual de Tutu Automotores (solo compradores, stock de la web).
// Laila atiende los celulares elegidos en la configuración; si no se eligió ninguno, el celular de Tutu Match
// (número tutuMatchNumero, por defecto 3512485401). Todos los demás, ARA.
import { q } from './db.js';

export const TUTU_MATCH_NUMERO = '3512485401';
const digitos = (t) => String(t || '').replace(/\D/g, '');

function cfg() { try { return JSON.parse(q.getSetting.get('ara')?.value || '{}'); } catch { return {}; } }

export function agenteDe(sid) {
  const c = cfg();
  const lista = Array.isArray(c.lailaSessions) ? c.lailaSessions : [];
  if (c.lailaEnabled === false) return 'ara';
  if (lista.length) return lista.includes(sid) ? 'laila' : 'ara';
  const n = digitos(c.tutuMatchNumero || TUTU_MATCH_NUMERO).slice(-10);
  const tel = digitos(q.getSession.get(sid)?.phone);
  return n && tel.endsWith(n) ? 'laila' : 'ara';
}
export const nombreAgente = (sid) => agenteDe(sid) === 'laila' ? 'Laila' : 'ARA';
