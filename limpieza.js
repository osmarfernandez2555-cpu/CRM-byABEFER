// Limpieza automática del disco: borra fotos, audios, videos y documentos de los chats
// con más de N días (por defecto 30). El mensaje queda en el chat; solo se borra el archivo.
// No toca la galería de recontacto, las sesiones de WhatsApp ni la base de datos.
import fs from 'fs';
import path from 'path';
import db, { q, DATA_DIR, espacioDisco } from './db.js';

const DEF = { enabled: true, dias: 30, ultimo: 0 };
export function getConfig() {
  try { return { ...DEF, ...JSON.parse(q.getSetting.get('limpieza')?.value || '{}') }; } catch { return { ...DEF }; }
}
function setConfig(c) { q.setSetting.run('limpieza', JSON.stringify(c)); }

const MEDIA = () => path.join(DATA_DIR, 'media');
const peso = (p) => { try { return fs.statSync(p).size; } catch { return 0; } };

export function limpiar() {
  const c = getConfig();
  const dias = Math.max(7, +c.dias || 30);
  const corte = Math.floor(Date.now() / 1000) - dias * 86400;
  let archivos = 0, bytes = 0;
  // 1) Archivos de mensajes viejos: se borra el archivo y el mensaje queda marcado como vencido ('')
  const viejos = db.prepare("SELECT session_id, id, media_file FROM messages WHERE media_file IS NOT NULL AND media_file != '' AND ts < ?").all(corte);
  const marcar = db.prepare("UPDATE messages SET media_file = '' WHERE session_id = ? AND id = ?");
  const lote = db.transaction((filas) => { for (const f of filas) marcar.run(f.session_id, f.id); });
  for (let i = 0; i < viejos.length; i += 500) {
    const parte = viejos.slice(i, i + 500);
    for (const f of parte) {
      const p = path.join(MEDIA(), f.media_file);
      if (!p.startsWith(MEDIA() + path.sep)) continue;
      const b = peso(p);
      try { fs.rmSync(p, { force: true }); if (b) { archivos++; bytes += b; } } catch {}
    }
    lote(parte);
  }
  // 2) Archivos sueltos en media/ más viejos que el corte (y los públicos temporales de más de 2 días)
  const corteMs = corte * 1000, cortePub = Date.now() - 2 * 86400e3;
  const recorrer = (dir) => {
    let lista; try { lista = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of lista) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { recorrer(p); continue; }
      try {
        const st = fs.statSync(p);
        const limite = p.startsWith(path.join(MEDIA(), 'pub') + path.sep) ? cortePub : corteMs;
        if (st.mtimeMs < limite) { fs.rmSync(p, { force: true }); archivos++; bytes += st.size; }
      } catch {}
    }
  };
  recorrer(MEDIA());
  const esp = espacioDisco();
  console.log(`🧹 Limpieza: borré ${archivos} archivos de más de ${dias} días (${Math.round(bytes / 1048576)} MB).` + (esp ? ` Disco: ${esp.libreMB} MB libres de ${esp.totalMB} MB` : ''));
  setConfig({ ...c, ultimo: Date.now(), ultimoResultado: { archivos, mb: Math.round(bytes / 1048576) } });
  return { archivos, mb: Math.round(bytes / 1048576), libreMB: esp?.libreMB ?? null };
}

// Corre 2 minutos después de arrancar y después una vez por día
export function startLimpieza() {
  const tick = () => {
    const c = getConfig();
    if (!c.enabled) return;
    if (Date.now() - (c.ultimo || 0) < 20 * 3600e3) return;
    try { limpiar(); } catch (e) { console.warn('🧹 Limpieza falló:', e.message); }
  };
  setTimeout(tick, 120e3);
  setInterval(tick, 3600e3).unref?.();
}
