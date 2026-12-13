// Apagado prolijo y red de seguridad del proceso.
//
// Por qué existe: en cada deploy Railway le manda SIGTERM al ARM viejo para pasarle el volumen /data al nuevo.
// Sin un manejador, Node se corta de golpe (código de salida 143, "muerto por señal") y Railway lo marca
// como "Deployment crashed" y manda el mail. Además, cortado de golpe puede dejar a medio escribir
// las credenciales de WhatsApp (auth/*/creds.json) o la base SQLite.
//
// Acá:
//  - SIGTERM / SIGINT: se dejan de aceptar conexiones, se cierran los celulares SIN desvincularlos,
//    se guarda la base (checkpoint del WAL) y se sale con código 0.
//  - Una promesa rechazada que nadie atrapó (un fetch a Gemini que falla, etc.) se anota en el log
//    en vez de tirar abajo todo el ARM (en Node 22 eso mata el proceso).
//  - Un error no atrapado se anota y se reinicia de forma ordenada (código 1, Railway lo levanta de nuevo).

let apagando = false;
let ctx = null;   // { server, io, wa, db }

export function registrar(c) { ctx = c; }

function log(...a) { try { console.log(...a); } catch {} }

export async function apagar(motivo, codigo = 0) {
  if (apagando) return;
  apagando = true;
  log(`🛑 Apagando el ARM (${motivo})…`);
  // Si algo se cuelga, a los 8 s se sale igual (Railway espera un poco antes de forzar)
  const limite = setTimeout(() => { log('🛑 Apagado forzado por tiempo'); process.exit(codigo); }, 8000);
  limite.unref?.();

  try { ctx?.io?.close(); } catch {}
  try { ctx?.server?.close(); } catch {}

  // Cerrar los celulares sin hacer logout: así el ARM nuevo reconecta con las mismas credenciales
  try {
    for (const [, s] of ctx?.wa?.sessions || []) {
      s.stopping = true;
      try { clearTimeout(s.vigia); } catch {}
      try { s.sock?.end(undefined); } catch {}
    }
  } catch (e) { log('apagado wa', e?.message); }

  // Darle un instante a Baileys para terminar de guardar creds.json
  await new Promise(r => setTimeout(r, 1500));

  try { ctx?.db?.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) { log('apagado wal', e?.message); }
  try { ctx?.db?.close(); } catch (e) { log('apagado db', e?.message); }

  log('🛑 ARM apagado bien');
  clearTimeout(limite);
  process.exit(codigo);
}

process.on('SIGTERM', () => { apagar('SIGTERM: Railway reemplaza el deploy'); });
process.on('SIGINT', () => { apagar('SIGINT'); });

process.on('unhandledRejection', (razon) => {
  console.error('⚠️ Promesa rechazada sin atrapar (el ARM sigue andando):', razon?.stack || razon);
});

process.on('uncaughtException', (err) => {
  console.error('💥 Error no atrapado:', err?.stack || err);
  apagar('error no atrapado', 1);
});
