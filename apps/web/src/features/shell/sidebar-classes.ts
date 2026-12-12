/**
 * Geometría y movimiento del sidebar (fuente única para el sidebar, la tarjeta de cuenta y las
 * pruebas).
 *
 * - El ancho anima con UNA curva (`--ease-sidebar`, 260 ms). Los iconos viven en cajas de 40 px
 *   ancladas a la izquierda (padding 12 px), así su X no cambia nunca: con el sidebar contraído
 *   (64 px) cada ítem es un botón cuadrado de 40×40 centrado.
 * - Las etiquetas NO se desmontan ni se reajustan: `whitespace-nowrap` dentro de un contenedor con
 *   `overflow: hidden` y solo cambia su opacidad (rápido al contraer, con leve retardo al expandir).
 */
export const SIDEBAR_WIDTH = { expanded: '16rem', collapsed: '4rem' } as const

/** Fundido de etiquetas ligado a `data-collapsed` del `<aside>` (grupo `sidebar`). */
export const sidebarFade =
  'whitespace-nowrap transition-opacity ease-out duration-200 delay-[70ms] group-data-[collapsed=true]/sidebar:pointer-events-none group-data-[collapsed=true]/sidebar:opacity-0 group-data-[collapsed=true]/sidebar:duration-100 group-data-[collapsed=true]/sidebar:delay-0'
