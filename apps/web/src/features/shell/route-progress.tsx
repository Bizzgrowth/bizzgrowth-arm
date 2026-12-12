import { useRouterState } from '@tanstack/react-router'
import { AnimatePresence, m } from 'motion/react'
import { useEffect, useState } from 'react'

/**
 * Barra de progreso superior durante navegaciones lentas (> 150 ms: carga de chunk o loader).
 * Solo anima `scaleX`/`opacity`.
 */
export function RouteProgress() {
  const pending = useRouterState({ select: (s) => s.status === 'pending' })
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!pending) {
      setVisible(false)
      return
    }
    const t = setTimeout(() => setVisible(true), 150)
    return () => clearTimeout(t)
  }, [pending])

  return (
    <AnimatePresence>
      {visible && (
        <m.div
          role="progressbar"
          aria-label="Cargando página"
          className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 origin-left bg-gradient-to-r from-primary via-primary to-gold"
          initial={{ scaleX: 0, opacity: 1 }}
          animate={{ scaleX: 0.85, transition: { duration: 2.4, ease: [0.1, 0.6, 0.3, 1] } }}
          exit={{ scaleX: 1, opacity: 0, transition: { duration: 0.3 } }}
        />
      )}
    </AnimatePresence>
  )
}
