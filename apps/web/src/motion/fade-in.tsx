import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { duration, ease } from './presets'

/** Aparición suave al montar. */
export function FadeIn({
  children,
  delay = 0,
  y = 12,
  className,
}: {
  children: ReactNode
  delay?: number
  y?: number
  className?: string
}) {
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: duration.slow, delay, ease: ease.outExpo }}
    >
      {children}
    </m.div>
  )
}
