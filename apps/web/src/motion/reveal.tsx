import { m, type UseInViewOptions, useInView, useReducedMotion } from 'motion/react'
import { type ReactNode, type RefObject, useRef } from 'react'
import { duration, ease, staggerContainer } from './presets'

interface RevealOptions {
  /** Margen del viewport (p. ej. "-10% 0px" dispara antes de que entre del todo). */
  margin?: UseInViewOptions['margin']
  /** Fracción visible necesaria (0–1). */
  amount?: number
  /** Animar solo la primera vez (por defecto). */
  once?: boolean
}

/**
 * Hook de revelado con scroll: devuelve `ref` e `inView` (siempre `true` si el usuario
 * prefiere menos movimiento, para no ocultar contenido).
 */
export function useRevealOnScroll<T extends Element = HTMLDivElement>({
  margin = '0px 0px -12% 0px',
  amount = 0.2,
  once = true,
}: RevealOptions = {}): { ref: RefObject<T | null>; inView: boolean } {
  const ref = useRef<T>(null)
  const reduce = useReducedMotion()
  const inView = useInView(ref, { margin, amount, once })
  return { ref, inView: reduce ? true : inView }
}

/** Bloque que aparece al entrar en pantalla. */
export function Reveal({
  children,
  className,
  delay = 0,
  y = 24,
  as = 'div',
}: {
  children: ReactNode
  className?: string
  delay?: number
  y?: number
  as?: 'div' | 'section' | 'li' | 'article'
}) {
  const Comp = m[as]
  return (
    <Comp
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2, margin: '0px 0px -10% 0px' }}
      transition={{ duration: duration.slower, delay, ease: ease.outExpo }}
    >
      {children}
    </Comp>
  )
}

/** Grupo que escalona a sus hijos `m.*` con `variants={staggerItem}` al entrar en pantalla. */
export function RevealGroup({
  children,
  className,
  stagger = 0.08,
  as = 'div',
}: {
  children: ReactNode
  className?: string
  stagger?: number
  as?: 'div' | 'ul' | 'section'
}) {
  const Comp = m[as]
  return (
    <Comp
      className={className}
      variants={staggerContainer(stagger)}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.15 }}
    >
      {children}
    </Comp>
  )
}
