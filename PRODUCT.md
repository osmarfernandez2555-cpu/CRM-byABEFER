# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- **Vendedores de Tutu Automotores**: usan el panel en la compu de la agencia (Polo 52, Autopista Córdoba–Rosario) y desde el celular en el salón. Cada uno entra con el nombre de su celular y ve solo ese celular.
- **Admin (Abel)**: ve todos los celulares, configura ARA, el Vigilante y los celulares conectados.

## Product Purpose
CRM-byABEFER junta varios celulares de WhatsApp de Tutu Automotores en un solo panel para ver y contestar mensajes (texto, audios —con reproducción ×2—, fotos y archivos). Éxito = **que ningún cliente quede sin respuesta**: ver rápido quién espera, contestar y agendar el seguimiento.

## Positioning
No es un WhatsApp Web más: integra a ARA (vendedora con IA que asesora, consigna, califica crédito por Ruthina y agenda visitas al Polo 52), el Vigilante (avisa por WhatsApp quién espera respuesta y las tareas de cada uno) y la conexión con Ruthina y Tutu Market (stock, fotos de autos, fichas de leads).

## Operating Context
- Chats 1 a 1 y grupos de varios celulares; los vendedores contestan desde el panel o desde su teléfono (lo leído en el teléfono se refleja en el panel; abrir un chat en el panel no lo marca leído en el teléfono).
- Herramientas por chat: Info lead (DNI, garante, auto que busca, permuta, crédito, tipo de operación, resumen con fechas), Autos y fotos (Tutu Market), Tarea, Reiniciar (números de prueba), pausar/activar ARA.
- Tareas y calendario por usuario; el Vigilante avisa a quien cargó la tarea.

## Capabilities and Constraints
- Un solo archivo de front (`public/index.html`, HTML/CSS/JS sin framework) servido por Express; tiempo real con Socket.IO; despliegue en Railway.
- Todo el texto en español rioplatense (vos). Zona horaria America/Argentina/Cordoba.
- Roles: admin (`PANEL_PASSWORD`) y vendedor (nombre del celular). El servidor valida cada acceso.
- Nunca mostrar montos ni bancos de crédito a clientes; el contrato de consignación es confidencial (solo lo usa ARA).

## Brand Commitments
- Marca Tutu Automotores (sub-marcas Tutu Market, Tutu Match). El panel es una herramienta interna: identidad sobria, verde como color de acción.

## Evidence on Hand
- Datos reales: chats, leads, citas, créditos y tareas en SQLite. No inventar clientes, cifras ni resultados en la interfaz.

## Product Principles
1. Quién espera respuesta tiene que verse primero.
2. Cada acción a un toque desde el chat (contestar, tarea, ficha, fotos).
3. El vendedor ve solo lo suyo; el admin, todo.
4. Lo automático (ARA, Vigilante) nunca debe esconder ni pisar lo que hizo una persona.

## Accessibility & Inclusion
WCAG 2.2 AA como base: contraste 4.5:1, uso completo con teclado, foco visible, objetivos táctiles cómodos en celular y respeto de "reducir movimiento".
