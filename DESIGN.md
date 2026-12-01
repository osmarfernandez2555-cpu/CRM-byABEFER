---
name: CRM-byABEFER
description: Panel de WhatsApp de Tutu Automotores con ARA, Vigilante y Tareas
colors:
  action: "#0d8244"
  action-deep: "#0b6e3a"
  action-tint: "#e3f6ec"
  outgoing-bubble: "#dcf7e3"
  incoming-bubble: "#ffffff"
  chat-wallpaper: "#efeae2"
  canvas: "#eef1f4"
  surface: "#ffffff"
  surface-quiet: "#f1f4f6"
  hairline: "#e3e7eb"
  ink: "#1d252c"
  ink-soft: "#47525c"
  ink-muted: "#5f6a74"
  rail: "#17212b"
  rail-raised: "#223040"
  alert: "#e0413a"
  alert-ink: "#b3261e"
  alert-tint: "#fdecea"
  read-tick: "#1a73c9"
  ara: "#5b3fd6"
  ara-tint: "#f5f3ff"
  warn-ink: "#9a6b00"
  warn-tint: "#fff4d6"
  rail-hover: "#2c3e51"
  rail-line: "#2f3f50"
  rail-selected: "#1f3a2e"
  rail-ink: "#c9d3dc"
  rail-ink-strong: "#d5dee6"
  rail-ink-soft: "#8fa1b2"
  status-offline: "#8a96a3"
  status-online: "#2ee07e"
  icon-ink: "#54656f"
  hairline-strong: "#cfd6dd"
  ink-faint: "#a6b0b8"
  dot-done: "#b8c2ca"
  selection: "#bfe9d1"
  alert-line: "#f8cfcb"
  ara-deep: "#4a33b8"
  ara-line: "#e4dcff"
  ara-wash: "#ede8ff"
  info-tint: "#e3f0fd"
  info-ink: "#1d6fbf"
  info-accent: "#5aa9f0"
  warn-accent: "#f5b82e"
  avatar-rust: "#c0592c"
  scrim: "rgba(10,20,30,.45)"
  shadow-soft: "rgba(15,30,45,.08)"
  shadow-faint: "rgba(0,0,0,.06)"
  placeholder: "#ddd"
  board-column: "#e7ebef"
  board-drop: "#dfe9e3"
  stage-green: "#0b6e3a"
  stage-blue: "#1d5fa8"
  stage-violet: "#4a33b8"
  stage-amber: "#865700"
  stage-red: "#b3261e"
  stage-gray: "#47525c"
  stage-teal: "#0b6b63"
  stage-rose: "#a3214f"
typography:
  title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.4
  meta:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.35
  chat-name:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.3
  lead:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.3
  section:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.25
  view-title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "19px"
    fontWeight: 700
    lineHeight: 1.2
  dialog-title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.2
  login-title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.2
  label:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.04em"
rounded:
  hair: "2px"
  xs: "3px"
  tag: "6px"
  sm: "8px"
  md: "10px"
  card: "12px"
  lg: "14px"
  dialog: "18px"
  composer: "22px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-primary-hover:
    backgroundColor: "{colors.action-deep}"
  button-ghost:
    backgroundColor: "{colors.surface-quiet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  pill:
    backgroundColor: "{colors.surface-quiet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "7px 12px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "11px 13px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
  rail-item:
    backgroundColor: "{colors.rail-raised}"
    textColor: "#c9d3dc"
    rounded: "{rounded.lg}"
    size: "46px"
---

# Design System: CRM-byABEFER

## Overview
**North Star: "Mostrador de la agencia".** Una herramienta de trabajo clara y ordenada, familiar para cualquiera que use WhatsApp: el vendedor tiene que ver en un vistazo quién espera respuesta y actuar con un toque. Nada decorativo compite con los chats. La identidad vive en los detalles precisos: el verde marca la acción, el rojo solo lo urgente, el violeta es ARA.

Anti-referencias: tableros con tarjetas iguales de "métricas", gradientes, vidrio, emojis como íconos.

## Colors
### Primary
- **Verde de acción** (`action` #0d8244): botones principales, chat/día seleccionado, foco, puntos de "pendiente". Texto blanco encima (4.9:1). `action-deep` para hover y para texto verde sobre `action-tint`.
### Secondary
- **Violeta ARA** (`ara` #5b3fd6): todo lo que hace o configura el bot.
- **Rojo de alerta** (`alert`, texto `alert-ink` sobre `alert-tint`): vencido, derivado esperando asesor, errores, borrar.
### Neutral
- Lienzo `canvas` gris frío, superficies blancas, `surface-quiet` para chips y botones secundarios, `hairline` para separadores. Fondo de chat `chat-wallpaper` (beige WhatsApp) y burbujas `outgoing-bubble`/`incoming-bubble`.
- Barra lateral oscura `rail` con sus tonos (`rail-hover`, `rail-selected`, `rail-ink*`). También es el fondo del login.
- Azul `info-*` solo para avisos informativos y tildes de leído; amarillo `warn-*` para "en revisión".
### Named Rules
- **Una sola urgencia:** el rojo se reserva para lo que requiere actuar ya. Nunca como decoración.
- **Texto secundario nunca más claro que `ink-muted`** (5:1 sobre `surface-quiet`).

## Typography
Fuente del sistema (system-ui) en todo: rápida y nativa en cada equipo.
### Hierarchy
- Título de vista 18–19px/700 · nombre de chat 15px/600 · cuerpo 14px · meta 12.5px · etiquetas en mayúsculas 11px/700 con 0.04em.
- Horas, fechas y contadores con `font-variant-numeric: tabular-nums`.

## Layout
Tres columnas en compu: barra de celulares (plegable, 220px abierta) · lista de chats 360px · conversación. Las vistas grandes (Tareas) ocupan lista + conversación. En celular (≤860px) una sola columna; la barra se abre por encima.
Espaciado en múltiplos de 4px; grupos apretados (8–12px) y separación generosa entre secciones (18–20px).

## Elevation & Depth
Plano. Separación por bordes finos `hairline`. Sombra suave con desplazamiento (`0 6px 24px rgba(15,30,45,.12)`) solo para lo que flota: ventanas, avisos y el formulario de tareas.

## Shapes
Radios redondeados y amables: 8px (pequeños), 10px (botones e inputs), 12–14px (tarjetas y paneles), 18px (ventanas), píldora para chips y estados.

## Components
### Buttons
Primario verde con texto blanco; secundario `surface-quiet`; peligro `alert-tint` con texto `alert-ink`. Botones de ícono redondos de 34–42px con `aria-label`.
### Chips
Píldoras de 12.5px/700 para acciones del chat (Reiniciar, Fotos a Market, Tarea, Info lead, Autos y fotos, ARA). Estados de color: verde (ARA responde), rojo (espera asesor), gris (apagado).
### Cards / Containers
Listas blancas con borde fino y separadores internos; nunca tarjetas anidadas.
### Inputs / Fields
Borde `hairline`, radio 10px, foco en verde. Etiqueta visible arriba; ayuda breve en gris; errores al lado del campo.
### Embudo (columnas)
Columnas `board-column` con tarjetas blancas de conversación (nombre, hora, último mensaje, celular, sin leer). Cada columna tiene un color de etapa (`stage-*`, texto oscuro sobre su tinte, ≥4.5:1). Se arrastra con el mouse; en celular y con teclado se mueve con el selector "Mover a otra columna" de cada tarjeta. Al soltar, la columna se resalta con `board-drop` y borde verde.
### Navigation
Barra lateral oscura con fila ícono + nombre; seleccionado en verde. Botón ☰ para abrirla/cerrarla.

## Do's and Don'ts
### Do:
- Íconos SVG de una sola familia (relleno, 24px de grilla) con `aria-hidden` cuando acompañan texto.
- Estados completos: vacío, cargando ("Guardando…"), error con la solución, confirmación antes de borrar.
- Foco visible en verde (`:focus-visible`), uso completo con teclado y objetivos táctiles ≥40px en celular.
- Respetar "reducir movimiento".
### Don't:
- Emojis como íconos de la interfaz (sí pueden ir dentro de mensajes de WhatsApp).
- Gradientes en texto, vidrio decorativo, bordes de color gruesos a un costado.
- Rojo o violeta fuera de su significado.
