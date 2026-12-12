/*
 * Deslizar sobre la foto de una tarjeta en pantallas táctiles: reglas puras (probadas
 * aparte). El gesto solo se toma si es claramente horizontal; uno vertical es scroll de la página
 * (el navegador lo maneja: la tarjeta lleva `touch-action: pan-y`).
 */

export const PHOTO_SWIPE = {
  /** Movimiento mínimo (px) antes de decidir el eje. */
  slop: 8,
  /** Fracción del ancho que confirma el cambio al soltar. */
  commitRatio: 0.2,
  /** Velocidad (px/ms) que confirma el cambio aunque el recorrido sea corto (gesto rápido). */
  commitVelocity: 0.35,
  /** Asentamiento (snap) al soltar. */
  settleMs: 280,
  /** Resistencia en los extremos o si la vecina aún no está lista (efecto goma). */
  edgeResistance: 0.28,
} as const

export type SwipeAxis = 'pending' | 'x' | 'y'

/** Eje del gesto: horizontal solo si domina claramente (|dx| > |dy|). */
export function swipeAxis(dx: number, dy: number, slop: number = PHOTO_SWIPE.slop): SwipeAxis {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return 'pending'
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
}

/** Vecina hacia la que se arrastra (dx < 0 = siguiente), o null si no existe (sin vuelta). */
export function swipeNeighbor(dx: number, active: number, count: number): number | null {
  if (dx === 0) return null
  const i = dx < 0 ? active + 1 : active - 1
  return i >= 0 && i < count ? i : null
}

/** Desplazamiento que se pinta: sigue al dedo, con goma si no hay vecina lista. */
export function swipeOffset(dx: number, width: number, neighborReady: boolean): number {
  if (neighborReady) return Math.max(-width, Math.min(width, dx))
  return dx * PHOTO_SWIPE.edgeResistance
}

/** Al soltar: índice destino (el mismo si no se confirma). */
export function swipeTarget({
  dx,
  velocity,
  width,
  active,
  count,
  neighborReady,
}: {
  dx: number
  /** px/ms (negativa = hacia la izquierda). */
  velocity: number
  width: number
  active: number
  count: number
  neighborReady: boolean
}): number {
  const neighbor = swipeNeighbor(dx, active, count)
  if (neighbor === null || !neighborReady || width <= 0) return active
  const far = Math.abs(dx) >= width * PHOTO_SWIPE.commitRatio
  // Un gesto rápido en la MISMA dirección del arrastre también confirma.
  const fast =
    Math.abs(velocity) >= PHOTO_SWIPE.commitVelocity && Math.sign(velocity) === Math.sign(dx)
  return far || fast ? neighbor : active
}
