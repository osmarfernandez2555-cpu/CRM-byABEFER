# CRM WhatsApp (multi-celular)

Panel web para ver y responder los WhatsApp de varios celulares desde un solo lugar.

- Conectás cada celular escaneando un QR (o con código de vinculación), igual que WhatsApp Web.
- Ves todos los chats juntos o filtrados por celular, con no leídos y búsqueda.
- Respondés con texto, fotos, videos, documentos y **notas de voz grabadas desde el navegador**.
- Los audios se escuchan con velocidad **1× / 1.5× / 2×** (queda recordada) y se encadenan como en WhatsApp.
- **ARA**, la vendedora estrella de Tutu: un bot de IA que responde los chats, asesora, toma consignaciones y ventas, y agenda citas en el Polo 52.
- Todo en tiempo real (Socket.IO). Los datos quedan en una base SQLite dentro de un volumen.

## Archivos

- `server.js`: servidor web, API, login y tiempo real
- `wa.js`: conexión de los celulares con WhatsApp (Baileys), guardado de mensajes y envíos
- `db.js`: base de datos SQLite
- `media.js`: conversión de audio con ffmpeg (incluido, no hay que instalar nada)
- `credito.js`: calificación crediticia vía Ruthina (`/api/bot/calificar`)
- `market.js`: búsqueda en Tutu Market (red Tutu Match) para ofrecer más opciones después de las de la web
- `stock.js`: lectura y búsqueda del stock de la web
- `skills.js`: habilidades de venta que vienen de fábrica
- `ara.js`: ARA (IA con Claude, herramientas para agendar citas, guardar clientes y pasar a un asesor)
- `public/index.html`: el dashboard

## Variables de entorno

- Se entra con el mail de la empresa (usuarios.js, usuarios de los accesos de TUTU). `SOLO_MAIL=0` vuelve a aceptar las contraseñas de abajo.
- `PANEL_PASSWORD`: contraseña del **administrador** (ve todos los celulares y la configuración de ARA) (**obligatoria**)
  - Cada vendedor entra con el **nombre de su celular** como contraseña (ej: `ISMAEL`, sin importar mayúsculas ni acentos) y solo ve los chats de ese celular. No puede ver otros celulares, ni conectar o borrar celulares, ni abrir la configuración de ARA.
- `DATA_DIR`: carpeta donde se guardan sesiones, base y archivos. En Railway: `/data`
- `SESSION_SECRET` (opcional): cualquier texto largo; si lo cambiás, se cierra la sesión del panel
- `GEMINI_API_KEY`: clave de Gemini. Si está, ARA responde con Gemini (elige sola el Flash más nuevo; se puede cambiar en ARA → General)
- `ANTHROPIC_API_KEY` (opcional): para que ARA responda con Claude
- `RUTHINA_BOT_KEY`: la misma clave que tiene Ruthina (compara-conejo). Con ella ARA califica clientes: pide el DNI, consulta los bancos en Ruthina y le dice al cliente si tiene crédito (nunca montos); si no califica, le pide otro DNI
- `GROQ_API_KEY`: para que ARA entienda los audios (Whisper en Groq; se transcriben y se ven en el panel). Alternativa: `OPENAI_API_KEY`
- `WA_LOG_LEVEL` (opcional): `warn` por defecto; `debug` para ver todo

## Probar en la PC

```bash
npm install
PANEL_PASSWORD=algo123 npm start
```

Abrí http://localhost:3000

## Subir a Railway

1. Subí esta carpeta a un repo nuevo de GitHub (por ejemplo `crm-whatsapp`).
2. Railway → **New Project** → **Deploy from GitHub repo** → elegí el repo.
3. En el servicio → **Variables**: `PANEL_PASSWORD` y `DATA_DIR=/data`.
4. En el servicio → clic derecho / **Attach Volume** → mount path: `/data`. (Sin volumen, cada deploy borra los celulares vinculados.)
5. **Settings → Networking → Generate Domain**.
6. Entrá al dominio, poné la contraseña y conectá el primer celular con el **+**.

## ARA (bot de ventas)

Botón **ARA** en la barra izquierda:

- **General**: prender/apagar, modo prueba (solo responde a los números que pongas), en qué celulares trabaja, horario de citas.
- **Entrenamiento**: personalidad, forma de vender y todo lo que sabe (stock, financiación, consignación, promos). Nunca inventa lo que no esté en Conocimiento.
- **Stock**: ARA lee sola el stock de tutuautomotores.com (API pública de WooCommerce) cada 12 horas (configurable), busca autos según lo que pide el cliente, pasa el link y manda las fotos por WhatsApp.
- **Habilidades**: técnicas de venta que aplica en cada chat (descubrir la necesidad, manejo de objeciones, llevar a la cita, negociación, competencia, leer al cliente, referidos). Se prenden, apagan, editan y se pueden crear propias. Basadas en sales-skills de Craig Hewitt (ver `CREDITOS.md`).
- **Probar a ARA**: simulador para chatear con ella sin WhatsApp (no guarda nada).
- **Citas** y **Clientes**: lo que ARA agenda y los datos que va juntando.

Reglas automáticas:

- Si una persona escribe en un chat (desde el panel o el celular), ARA se calla en ese chat por las horas configuradas.
- Si el cliente pide un asesor o hay un reclamo, ARA lo deriva, se calla y avisa en el panel (🙋).
- En cada chat, el botón de arriba a la derecha pausa o reactiva a ARA.
- Nunca responde en grupos.


## 🤝 ARA y Laila dentro de Kommo (bot externo, ClikData)

- Con las líneas de ARA y Tutu Match en Kommo por la API oficial, el Salesbot de ClikData hace POST (form-urlencoded) a `/kommo/bot/ara/<secreto>` o `/kommo/bot/laila/<secreto>`. El ARM contesta 200, busca el teléfono del cliente en Kommo con el ID del lead, guarda el mensaje en el chat del celular de esa línea y ARA / Laila lo trabajan como siempre. Todo lo que el bot responde en esa tanda se manda una vez a la `return_url` (Bearer token de Kommo).
- En esas líneas el bot ya no contesta por WhatsApp Web (no se pelean las conexiones). Por Kommo solo va texto: nada de fotos, audios ni stickers.
- Variable en Railway: `KOMMO_TOKEN` (la pasa ClikData por privado). Opcional: `KOMMO_SUBDOMINIO` (por defecto admtutuautomotores).
- Las URLs para ClikData, el celular de cada línea y el registro están en Derivación → 🤝 ARA y Laila dentro de Kommo.

## 📨 Aviso de derivación a Kommo (ClikData)

- Cuando ARA o Laila terminan de trabajar un lead (lo derivan a un asesor o dejan la visita agendada/anotada), el ARM hace un POST al webhook de ClikData y Kommo mueve el lead a la columna de la línea (`ara` o `laila`) y le asigna el comercial. La nota lleva todo lo que el bot le tomó al cliente.
- Variables en Railway: `KOMMO_CLAVE_ARA` y `KOMMO_CLAVE_LAILA` (las entrega ClikData, una por línea). Opcionales: `KOMMO_WEBHOOK_URL`, `KOMMO_EMPRESA`.
- El estado y los últimos avisos se ven en Derivación.

## 🔁 Recontacto y cierre de leads (ARA y Laila)

- Antes de cerrar (visita o asesor) ARA y Laila juntan todo: compra o venta, qué auto, cómo paga (contado / financiado / permuta). Si financia, califican el DNI e insisten hasta 5 DNI; si ninguno califica, el lead pasa a **Perdido** ("No califica").
- Si el cliente deja de contestar: 1° mensaje + sticker a la hora, 2° con imagen/meme a las 2 h, 3° a 5° con imagen cada X horas y el 6° de cierre (sorteo de hamburguesas el 5 de cada mes). Todo configurable en la barra → **Recontacto**, donde también se suben los stickers y memes y se ve la lista del sorteo.

## 📱 Redes sociales: Instagram y Facebook (API oficial de Meta)

- Los mensajes privados y los comentarios de Instagram y de la página de Facebook entran al ARM como un "celular" más (Celulares → Redes sociales → **Conectar Instagram / Facebook**).
- ARA responde los mensajes privados (no los comentarios). Todo lo demás funciona igual: derivación, embudo, orígenes (los anuncios quedan como "Campaña"), tareas, Vigilante.
- Comentarios: se responde **en público** (debajo del comentario) o **por privado** (un DM por comentario, regla de Meta).
- Regla de Meta: solo se le puede escribir a alguien que escribió primero, y hasta 24 h después de su último mensaje.
- Configuración (una vez): app tipo Empresa en developers.facebook.com con Messenger, Instagram y Facebook Login for Business; variables `META_APP_ID` y `META_APP_SECRET` en Railway; la URL del webhook, el token de verificación y la URI de redirección aparecen en el panel. Para clientes reales Meta pide verificar el negocio y App Review.

## 🔀 Derivación de consultas (bandeja compartida)

- El cliente siempre le escribe al mismo número (ARA, Laila…). Cuando ARA o Laila derivan, o alguien toca **Derivar** en el encabezado del chat, el repartidor le pasa la consulta a un vendedor.
- Regla: si el cliente ya tenía vendedor, vuelve con el mismo; si no, **por turno** entre los vendedores disponibles ahora (días y horario de cada uno). El turno se guarda, así sigue bien aunque se reinicie el servidor.
- El chat le aparece al vendedor en su CRM (entra con el nombre de su celular) y contesta **desde el mismo número**. Además el Vigilante le manda un WhatsApp con la ficha y el link al chat.
- La consulta no se le saca al vendedor durante 24 h (configurable). A los 15 min sin respuesta se le manda un recordatorio; recién a las 24 h, si sigue sin respuesta, pasa al siguiente. Si ya pasó por todos, le avisa al admin.
- Admin: barra de celulares → 🔀 Derivación (vendedores de la ronda, días, horario, WhatsApp para avisar, minutos). Cada vendedor puede apagar "Recibo consultas" en su barra.

## 👁️ Vigilante (clientes sin respuesta)
Agente que revisa todos los celulares cada 5 minutos. Si un cliente escribió y nadie le contestó en 60 minutos (configurable), manda un WhatsApp desde el celular **EX ARA** (número 3516185772) al **3704415138** con la lista: nombre, número, celular y hace cuánto espera.
- Avisa una sola vez por cada espera; junta varios clientes en un mensaje.
- Solo avisa de 08:00 a 21:00 (configurable); lo de la noche sale junto a la mañana.
- Ignora grupos, chats entre celulares de Tutu y cierres como "ok", "gracias" o 👍.
- Se configura desde el panel (solo admin): barra de celulares → 👁️ Vigilante.

## 📅 Tareas y calendario
Cada usuario (admin o vendedor) tiene su agenda: barra de celulares → **Tareas**, o el botón **＋ Tarea** arriba de un chat (queda vinculada a ese cliente).
- Calendario mensual + lista del día, vencidas sin hacer y próximos 14 días.
- El vendedor ve solo sus tareas; el admin ve todas (con quién la cargó).
- El **Vigilante** le avisa por WhatsApp (desde EX ARA) **solo a quien cargó la tarea**, al número personal que puso: 30 min antes, a la hora y, si sigue sin hacer, una hora después. Sin hora = aviso a las 9.

## 🗂️ Embudo (columnas)
- Arriba de cada chat hay un selector de etapa (Nuevo, En conversación, Visita agendada, Lead ganado, Lead perdido…). La etapa aparece como etiqueta en la lista de chats.
- Barra de celulares → **Embudo**: todas las conversaciones en columnas. Se arrastran de una columna a otra (o se usa "Mover a otra columna" en cada tarjeta, para celular y teclado). Tocar una tarjeta abre el chat.
- El vendedor ve solo las de su celular; el admin todas (o las del celular elegido).
- **Editar columnas** (solo admin): cambiar nombre y color, ordenar, agregar y sacar. Si se saca una columna con conversaciones, se elige a cuál pasan.

## 🏷️ Origen del lead
- Arriba de cada chat: **Origen** (Campaña, Web Tutu, Tutu Market, Instagram, Marketplace, Referido, Otro…). Al elegir Campaña se puede escribir cuál.
- **Automático:** si el cliente escribe desde un anuncio de Facebook/Instagram (click-to-WhatsApp), queda en Campaña con el nombre del anuncio. Si no, se buscan las palabras clave de cada origen en sus primeros mensajes. Lo que se pone a mano nunca lo pisa la detección.
- En el **Embudo**: etiqueta de origen en cada tarjeta y filtro por origen. **Editar orígenes** (admin): nombre, color y palabras clave.

## 🤖 Dos agentes: ARA y Laila
- **ARA — asesora virtual de Tutu Automotores:** solo atiende compradores. Ofrece únicamente autos de la web de Tutu (si no hay el modelo, lo dice y ofrece parecidos), califica crédito y busca cerrar la visita al Polo 52. Deriva solo si piden un asesor o no tiene la información. A quien quiere vender le pasa el número de Tutu Match (3512485401). No menciona Tutu Market.
- **Laila — asesora exclusiva de Tutu Match:** explica Tutu Match y pregunta si quiere comprar o vender.
  - Compra: nombre, auto que busca (marca, modelo, año, versión…), contado / permuta / financiar; si financia, DNI + DNI de un garante; califica, pide más garantes si no califica; si califica (o es contado) lo deriva a un asesor con toda la info y le deja el link de Tutu Market.
  - Venta: el flujo de Tutu Match (datos, fotos a Tutu Market, consignación virtual/física, seguimiento).
- Laila atiende el celular con el número de Tutu Match (o los que se marquen en Configuración → pestaña Laila); ARA, el resto. Las fotos de clientes solo se suben a Tutu Market en los celulares de Laila.

## Lolo — asesor de consignas (11/12/2026)
- Tercer agente de IA. Atiende el celular **LOLO CONSIGNA** (+54 9 351 767-3090) o los que se marquen en *ARA, Laila y Lolo → Lolo*.
- 100% consignas: saca los datos del auto, convence con beneficios y manejo de objeciones y agenda la visita de peritaje para que quede en consignación. Usa el contrato (confidencial, nunca se muestra). No carga autos en Tutu Market.
- Laila sigue atendiendo a quien quiere vender y lo carga en Tutu Market (base de Tutu Match); además le cuenta que puede dejarlo en consignación con Tutu y le pasa el número de Lolo.
- Voz de los audios: masculina (Puck por defecto).
- Kommo: línea `lolo` (URL en Derivación → 🤝; aviso de derivación con la variable `KOMMO_CLAVE_LOLO`).

## Celulares protegidos (14/12/2026)
- El celular de Adrián (cualquier sesión cuyo número termine en 3513454412) queda protegido solo, desde que se conecta.
- Para verlo hay que pedir un código: llega por WhatsApp a +54 9 351 345-4412 (desde el celular del Vigilante), vence en 5 min, 5 intentos. Con el código, ese usuario lo ve por 8 horas.
- Sin código no se ven sus chats, mensajes ni fotos (ni en "Todos"), no se puede mandar nada y no llegan sus eventos en vivo.
- Los bots (ARA, Laila, Lolo, recontacto, embudo) no trabajan ahí y el Vigilante no lo nombra.
- Config: `GET/PUT /api/privado` (telefonos protegidos por número; sesiones: { id: teléfono de verificación }).

## Aprobación de cierres de venta

La web "Cierre de venta TUTU" manda cada cierre completo a `POST /api/externo/cierre` (header `x-arm-key` = `CIERRE_ARM_KEY`). El ARM lo envía (PDF + resumen) desde el celular de los avisos del Vigilante a 3704415138 y 3513454412. Cuando Adrián (3513454412) contesta **ok** (citando el cierre, o si no al último pendiente), se avisa a 3704415138 y 3517452616: "Adrián dio el ok al siguiente cierre" (a 3517452616 también le llega el PDF). Números configurables con `CIERRE_ENVIAR_A`, `CIERRE_APRUEBA` y `CIERRE_AVISAR_OK`.

## Papeles de los autos por WhatsApp

Las fotos y los PDF que un teléfono autorizado le manda al celular de los avisos del Vigilante se guardan en la carpeta del auto, en Drive (`papeles.js`). Lo hace la web de documentación del panel tutu-appshet: ahí se cargan los teléfonos autorizados (`DOCS_WHATSAPP_TEL`). Sin teléfonos cargados no cambia nada. A los autorizados les contesta esa web y no ARA. Prueba: `node --test pruebas/papeles.test.js`.
