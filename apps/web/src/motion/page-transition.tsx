import { useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** ¿El navegador soporta View Transitions? (se usa solo para el cambio de tema). */
export const supportsViewTransitions =
  typeof document !== 'undefined' && typeof document.startViewTransition === 'function'

/**
 * Contenedor de transición entre rutas.
 *
 * La página nueva se monta AL INSTANTE y solo se anima su entrada con CSS (`.page-enter`,
 * 180 ms, opacidad + leve desplazamiento). No hay animación de salida ni View Transitions:
 * ambas retienen la página anterior y hacían que los clics rápidos entre módulos se perdieran.
 * Con `prefers-reduced-motion` la animación se desactiva en CSS.
 *
 * `routeKey` agrupa rutas: por defecto el pathname completo.
 */
export function PageTransition({
  children,
  className,
  routeKey,
}: {
  children: ReactNode
  className?: string
  routeKey?: string
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const key = routeKey ?? pathname
  return (
    <div key={key} className={cn('page-enter', className)}>
      {children}
    </div>
  )
}
