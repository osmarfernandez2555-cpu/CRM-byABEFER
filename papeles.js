// PAPELES DE LOS AUTOS POR WHATSAPP: la foto o el PDF que un teléfono autorizado le manda al celular de los avisos
// (el del Vigilante) se guarda en la carpeta del auto, en Drive. Lo decide y lo guarda la web de documentación del panel
// (tutu-appshet, documentacion-whatsapp.js); acá solo se le pasa el mensaje y se manda lo que contesta.
//  - Los teléfonos autorizados se cargan en el panel. Al resto no se le contesta nada y su mensaje no sale del ARM.
//  - Sin claves: el panel recibe un código de un solo uso y viene a buscar el mensaje a /api/externo/papel/<código>.
//  - El "ok" que aprueba un cierre de venta y los "gracias" no se mandan: siguen como siempre.
import crypto from 'crypto';

const CORTESIA = /^\s*(ok+|oka+|okay|okey|ok\s*dale|dale\s*ok|dale+|(muchas )?gracias+|genial|listo|perfecto|joya|buen[ií]simo|bueno|👍|🙏|👌|🙌|✅)[\s!.👍🙏👌✅]*$/iu;
const CACHE = 10 * 60e3, UN_DIA = 86400;

export function crearPapeles({ wa, sesionEmisora, panel, esperaMs = 8000 }) {
  const pendientes = new Map(), autorizados = new Map(), colas = new Map();
  const URL_PANEL = String(panel || 'https://tutu-appshet-production.up.railway.app').replace(/\/+$/, '');

  // El panel busca el mensaje una sola vez. La consulta corta a los 8 s: si el panel no anda, los bots no pueden quedar esperando.
  const entregar = (codigo) => { const p = pendientes.get(codigo); pendientes.delete(codigo); return p || null; };
  async function mandar(mensaje) {
    const codigo = crypto.randomBytes(32).toString('hex'); pendientes.set(codigo, mensaje);
    try {
      const r = await fetch(URL_PANEL + '/api/documentacion/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ codigo }), signal: AbortSignal.timeout(mensaje.consulta ? 8000 : 180000) });
      if (!r.ok) throw new Error('El panel contestó ' + r.status);
      return await r.json();
    } finally { pendientes.delete(codigo); }
  }
  async function autorizado(tel) {
    const a = autorizados.get(tel); if (a && Date.now() - a.at < CACHE) return a.si;
    try { const si = (await mandar({ tel, consulta: true })).autorizado === true; if (autorizados.size > 2000) autorizados.clear(); autorizados.set(tel, { si, at: Date.now() }); return si; }
    catch (e) { console.warn('📄 Papeles: no pude consultar el panel:', e.message); return a ? a.si : false; }
  }

  async function procesar(m, tel) {
    if (m.type === 'text' ? !m.text || CORTESIA.test(m.text) : !['image', 'document', 'video', 'audio'].includes(m.type)) return;
    const mensaje = { tel, id: m.id, texto: m.text || '' }, decir = (t) => wa.sendText(m.session_id, m.jid, t, { byBot: true });
    try {
      if (m.type !== 'text') {
        const mime = String(m.media_mime || '').split(';')[0]; mensaje.archivo = { mime, nombre: m.file_name || '' };
        if (/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(mime)) mensaje.archivo.dataB64 = (await wa.leerArchivo(m.session_id, m.id)).toString('base64');
      }
      let r; for (let i = 0; ; i++) { try { r = await mandar(mensaje); break; } catch (e) { if (i >= 2) throw e; await new Promise(x => setTimeout(x, esperaMs * (i + 1))); } }
      if (r.responder) await decir(r.responder);
    } catch (e) {
      console.error('📄 Papeles:', e.message);
      await decir('No pude guardarlo en este momento. Reenviámelo en unos minutos.').catch(() => {});
    }
  }

  // Devuelve false si el mensaje no es de esto, o una promesa: true = lo atendió, y los bots no contestan.
  function atiende(m) {
    if (!m || m.from_me || !/@s\.whatsapp\.net$/.test(m.jid || '') || (m.ts && Date.now() / 1000 - m.ts > UN_DIA) || sesionEmisora()?.id !== m.session_id) return false;
    const tel = m.jid.split('@')[0].replace(/\D/g, '').slice(-10);
    return autorizado(tel).then(si => {
      if (!si) return false;
      const cola = (colas.get(tel) || Promise.resolve()).then(() => procesar(m, tel)).catch(() => {});   // de a uno y en orden
      colas.set(tel, cola); cola.then(() => { if (colas.get(tel) === cola) colas.delete(tel); });
      return true;
    });
  }
  return { atiende, entregar };
}
