// node --test pruebas/papeles.test.js : papeles por WhatsApp, con el panel y el celular simulados.
import { test } from 'node:test'; import assert from 'node:assert'; import http from 'node:http';
import { crearPapeles } from '../papeles.js';
test('solo pasa al panel lo de los autorizados', async () => {
  const visto = [], dicho = []; let p, fallas = 0;
  const s = http.createServer(async (q, r) => { let b = ''; for await (const x of q) b += x; const m = p.entregar(JSON.parse(b).codigo); assert.equal(p.entregar(JSON.parse(b).codigo), null, 'el código sirve una vez');
    if (!m.consulta && fallas) { fallas--; r.statusCode = 500; return r.end(); } visto.push(m); r.end(JSON.stringify(m.consulta ? { autorizado: m.tel === '3515550001' } : { responder: 'Guardado ' + m.texto })); });
  await new Promise(x => s.listen(0, x));
  p = crearPapeles({ panel: 'http://127.0.0.1:' + s.address().port, esperaMs: 5, sesionEmisora: () => ({ id: 'avisos' }), wa: { sendText: async (sid, jid, t, o) => { assert.ok(o.byBot); dicho.push(t); }, leerArchivo: async () => { await new Promise(x => setTimeout(x, 20)); return Buffer.from('foto'); } } });
  const m = (o) => ({ session_id: 'avisos', jid: '5493515550001@s.whatsapp.net', id: 'a' + Math.random(), type: 'text', text: '', ts: Date.now() / 1000, ...o }), listo = () => new Promise(x => setTimeout(x, 120));
  for (const o of [{ session_id: 'ventas' }, { from_me: 1 }, { jid: '123@g.us' }, { ts: 1000 }]) assert.equal(p.atiende(m({ text: 'x', ...o })), false);
  assert.equal(await p.atiende(m({ jid: '5493519999999@s.whatsapp.net', text: 'secreto de un cliente' })), false); assert.ok(!JSON.stringify(visto).includes('secreto'));
  for (const t of ['ok', 'OK 👍', 'gracias']) assert.equal(await p.atiende(m({ text: t })), true); await listo(); assert.equal(dicho.length, 0);
  p.atiende(m({ type: 'image', media_mime: 'image/jpeg', text: 'uno' })); await p.atiende(m({ text: 'dos' })); await listo(); assert.deepEqual(dicho, ['Guardado uno', 'Guardado dos'], 'en orden');
  assert.equal(visto.find(x => x.texto === 'uno').archivo.dataB64, Buffer.from('foto').toString('base64'));
  fallas = 1; await p.atiende(m({ text: 'tres' })); await listo(); assert.equal(dicho.pop(), 'Guardado tres'); fallas = 9; await p.atiende(m({ text: 'cuatro' })); await listo(); assert.match(dicho.pop(), /Reenviámelo/);
  s.close();
});
