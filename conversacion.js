// LINK DE LA CONVERSACIÓN: una página de solo lectura con toda la charla del cliente, para que el vendedor
// (o el comercial en Kommo) pueda ver todo si le queda una duda, sin entrar al ARM.
// El link lleva un código imposible de adivinar y vence a los 30 días.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db, { q, DATA_DIR } from './db.js';

db.exec(`CREATE TABLE IF NOT EXISTS chat_links (token TEXT PRIMARY KEY, session_id TEXT NOT NULL, jid TEXT NOT NULL, created_at INTEGER, expira INTEGER)`);
const st = {
  dePorChat: db.prepare('SELECT * FROM chat_links WHERE session_id = ? AND jid = ? AND expira > ? ORDER BY created_at DESC LIMIT 1'),
  get: db.prepare('SELECT * FROM chat_links WHERE token = ? AND expira > ?'),
  add: db.prepare('INSERT INTO chat_links (token, session_id, jid, created_at, expira) VALUES (?,?,?,?,?)'),
};
const URL_BASE = () => (process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : 'https://arm-byabefer-production.up.railway.app')).replace(/\/$/, '');
const DIAS = 30;

export function linkConversacion(sid, jid) {
  const ahora = Date.now();
  let r = st.dePorChat.get(sid, jid, ahora + 7 * 86400 * 1000);   // reusa uno que dure por lo menos 7 días más
  if (!r) { r = { token: crypto.randomBytes(18).toString('base64url') }; st.add.run(r.token, sid, jid, ahora, ahora + DIAS * 86400 * 1000); }
  return `${URL_BASE()}/c/${r.token}`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ETQ = { image: '📷 Foto', video: '🎥 Video', audio: '🎤 Audio', ptt: '🎤 Audio', document: '📄 Archivo', sticker: '🙂 Sticker', location: '📍 Ubicación' };

export function pagina(token) {
  const l = st.get.get(token, Date.now());
  if (!l) return null;
  const chat = q.getChat.get(l.session_id, l.jid) || {};
  const nombre = q.getLead.get(l.session_id, l.jid)?.nombre || chat.name || '+' + l.jid.split('@')[0];
  const via = q.getSession.get(l.session_id)?.name || '';
  const msgs = db.prepare('SELECT id, from_me, by_bot, ts, type, text, media_file FROM messages WHERE session_id = ? AND jid = ? ORDER BY ts ASC LIMIT 1500').all(l.session_id, l.jid);
  const fecha = (t) => new Date(t * 1000).toLocaleString('es-AR', { timeZone: 'America/Argentina/Cordoba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const filas = msgs.map(m => {
    const quien = !m.from_me ? '' : m.by_bot ? '<b class="q">🤖 Bot</b>' : '<b class="q">Tutu</b>';
    const img = m.type === 'image' || m.type === 'sticker';
    const media = m.media_file && img ? `<img src="/c/${esc(token)}/m/${encodeURIComponent(m.id)}" alt="" loading="lazy">` : (m.type !== 'text' ? `<span class="et">${ETQ[m.type] || '📎 ' + esc(m.type)}</span>` : '');
    const txt = m.text ? `<p>${esc(m.text).replace(/\n/g, '<br>')}</p>` : '';
    return `<div class="m ${m.from_me ? 'yo' : 'el'}">${quien}${media}${txt}<time>${fecha(m.ts)}</time></div>`;
  }).join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Conversación · ${esc(nombre)}</title><style>
body{margin:0;font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#efeae2;color:#111b21}
header{position:sticky;top:0;background:#0b6e3a;color:#fff;padding:12px 16px}header b{display:block;font-size:17px}header span{font-size:13px;opacity:.9}
main{max-width:760px;margin:0 auto;padding:12px 10px 40px;display:flex;flex-direction:column;gap:6px}
.m{max-width:82%;padding:7px 10px 4px;border-radius:10px;box-shadow:0 1px 1px rgba(0,0,0,.08);word-wrap:break-word}
.el{align-self:flex-start;background:#fff}.yo{align-self:flex-end;background:#d9fdd3}
.m p{margin:0}.q{display:block;font-size:12px;color:#5b3fd1}.et{display:block;color:#54656f;font-size:13px}
.m img{display:block;max-width:100%;max-height:320px;border-radius:6px;margin:2px 0 4px}
time{display:block;text-align:right;font-size:11px;color:#667781;margin-top:2px}
footer{text-align:center;font-size:12px;color:#667781;padding:10px}
</style></head><body><header><b>${esc(nombre)}</b><span>Conversación con ${esc(via)} · solo lectura</span></header>
<main>${filas || '<p>Sin mensajes.</p>'}</main><footer>Tutu Automotores · este link vence a los ${DIAS} días</footer></body></html>`;
}

export function mediaDe(token, msgId) {
  const l = st.get.get(token, Date.now());
  if (!l) return null;
  const m = db.prepare('SELECT media_file, media_mime FROM messages WHERE session_id = ? AND jid = ? AND id = ?').get(l.session_id, l.jid, msgId);
  if (!m?.media_file) return null;
  const p = path.join(DATA_DIR, 'media', m.media_file);
  return fs.existsSync(p) ? { path: p, mime: m.media_mime } : null;
}
