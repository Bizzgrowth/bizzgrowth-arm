import { AnimatePresence, m } from 'motion/react'
import type { ReactNode } from 'react'
import { duration, ease } from './presets'

/**
 * Transición skeleton → contenido sin saltos: el skeleton se desvanece y el contenido entra
 * con un leve desplazamiento. El skeleton debe reservar el mismo alto que el contenido (sin CLS).
 */
export function SkeletonSwap({
  loading,
  skeleton,
  children,
  className,
}: {
  loading: boolean
  skeleton: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {loading ? (
        <m.div
          key="skeleton"
          className={className}
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: duration.fast } }}
          aria-busy="true"
        >
          {skeleton}
        </m.div>
      ) : (
        <m.div
          key="content"
          className={className}
          initial={{ opacity: 0, y: 6 }}
          animate={{
            opacity: 1,
            y: 0,
            transition: { duration: duration.base, ease: ease.outExpo },
          }}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  )
}
