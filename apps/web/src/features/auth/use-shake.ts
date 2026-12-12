import { useReducedMotion } from 'motion/react'
import { useAnimate } from 'motion/react-mini'
import { useCallback } from 'react'

/**
 * Sacudida horizontal para señalar un error de envío. Usa la versión mini de `useAnimate`
 * (Web Animations API, ~2 KB) y se omite con movimiento reducido.
 */
export function useShake<T extends Element = HTMLFormElement>() {
  const [scope, animate] = useAnimate<T>()
  const reduce = useReducedMotion()
  const shake = useCallback(() => {
    if (reduce || !scope.current) return
    void animate(
      scope.current,
      {
        transform: [
          'translateX(0)',
          'translateX(-10px)',
          'translateX(9px)',
          'translateX(-6px)',
          'translateX(4px)',
          'translateX(0)',
        ],
      },
      { duration: 0.42, ease: 'easeOut' },
    )
  }, [animate, reduce, scope])
  return [scope, shake] as const
}
