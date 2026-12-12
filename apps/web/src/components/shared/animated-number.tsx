import { useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { formatInteger } from './formatters'

const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t))

/**
 * Contador animado (de su valor anterior al nuevo) con `requestAnimationFrame` y curva
 * easeOutExpo. Solo cambia texto (sin layout); con `prefers-reduced-motion` muestra el valor
 * final directamente. El valor accesible siempre es el final (texto `sr-only`).
 */
export function AnimatedNumber({
  value,
  format = formatInteger,
  duration = 1100,
  className,
}: {
  value: number
  format?: (n: number) => string
  /** Duración en ms. */
  duration?: number
  className?: string
}) {
  const reduce = useReducedMotion()
  const [display, setDisplay] = useState(reduce ? value : 0)
  const fromRef = useRef(reduce ? value : 0)

  useEffect(() => {
    if (reduce) {
      fromRef.current = value
      setDisplay(value)
      return
    }
    const from = fromRef.current
    if (from === value) return
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const current = from + (value - from) * easeOutExpo(t)
      fromRef.current = current
      setDisplay(current)
      if (t < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = value
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, duration, reduce])

  return (
    <span className={className}>
      <span aria-hidden="true">
        {format(Number.isInteger(value) ? Math.round(display) : display)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </span>
  )
}
