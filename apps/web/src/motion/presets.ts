import type { Transition, Variants } from 'motion/react'

/**
 * Presets de movimiento. Reglas:
 * - Animar solo `opacity` y `transform` (compositor). Nunca width/height/top/left con motion.
 * - Entradas 200–400 ms con `easeOutExpo`; salidas más cortas (120–200 ms).
 * - `MotionConfig reducedMotion="user"` (en MotionProvider) anula transformaciones si el
 *   usuario pide menos movimiento; las opacidades se conservan.
 */

export const ease = {
  outExpo: [0.16, 1, 0.3, 1],
  inOutQuart: [0.76, 0, 0.24, 1],
  out: [0.33, 1, 0.68, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>

export const duration = { fast: 0.15, base: 0.25, slow: 0.4, slower: 0.6 } as const

export const spring = {
  /** Indicadores (tabs, nav activo): rápido, sin rebote visible. */
  snappy: { type: 'spring', stiffness: 520, damping: 40, mass: 0.8 },
  /** Paneles y tarjetas. */
  gentle: { type: 'spring', stiffness: 260, damping: 30 },
  /** Botones/press con un leve rebote. */
  bouncy: { type: 'spring', stiffness: 600, damping: 22 },
  /** Layout de listas. */
  layout: { type: 'spring', stiffness: 380, damping: 36 },
} as const satisfies Record<string, Transition>

export const fade: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: duration.base, ease: ease.out } },
  exit: { opacity: 0, transition: { duration: duration.fast } },
}

export const slideUp: Variants = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: { duration: duration.slow, ease: ease.outExpo } },
  exit: { opacity: 0, y: -8, transition: { duration: duration.fast, ease: ease.out } },
}

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  visible: { opacity: 1, scale: 1, transition: { duration: duration.base, ease: ease.outExpo } },
  exit: { opacity: 0, scale: 0.98, transition: { duration: duration.fast } },
}

/** Contenedor que escalona a sus hijos (`staggerItem`). */
export function staggerContainer(stagger = 0.06, delayChildren = 0): Variants {
  return {
    hidden: {},
    visible: { transition: { staggerChildren: stagger, delayChildren } },
    exit: { transition: { staggerChildren: stagger / 2, staggerDirection: -1 } },
  }
}

export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: duration.slow, ease: ease.outExpo } },
  exit: { opacity: 0, y: 6, transition: { duration: duration.fast } },
}

/** Ítems de listas con `layout`: entrar/salir sin saltos (usar dentro de AnimatePresence). */
export const listItem: Variants = {
  hidden: { opacity: 0, scale: 0.98, y: 8 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: duration.base, ease: ease.outExpo },
  },
  exit: { opacity: 0, scale: 0.98, transition: { duration: duration.fast } },
}

/** Props listas para `m.*`: `<m.div {...enter(slideUp)} />`. */
export const enter = (variants: Variants) =>
  ({ variants, initial: 'hidden', animate: 'visible', exit: 'exit' }) as const
