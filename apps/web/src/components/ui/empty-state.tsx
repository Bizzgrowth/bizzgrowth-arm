import type { LucideIcon } from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ease } from '@/motion/presets'

/**
 * Estado vacío ilustrado: icono en una baldosa con anillos concéntricos (pulso suave en CSS),
 * título, descripción y acciones. Entra con fundido y el icono con resorte.
 *
 * El título es `h2` por defecto (cuelga del `h1` de la página: nunca salta niveles); dentro de
 * una tarjeta o sección con título propio se pasa `titleAs="h3"`/`"h4"` (axe `heading-order`).
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  actions,
  className,
  children,
  titleAs: Title = 'h2',
}: {
  icon: LucideIcon
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
  children?: ReactNode
  /** `h1` solo cuando el estado vacío ES la página (404 del catálogo). */
  titleAs?: 'h1' | 'h2' | 'h3' | 'h4'
}) {
  return (
    <m.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: ease.outExpo }}
      className={cn(
        'flex flex-col items-center justify-center gap-5 px-6 py-12 text-center',
        className,
      )}
    >
      <div className="relative grid size-28 place-items-center" aria-hidden="true">
        <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle,color-mix(in_oklch,var(--primary)_16%,transparent),transparent_70%)]" />
        <span className="absolute inset-2 rounded-full border border-primary/10 motion-safe:animate-[ring-pulse_3.2s_ease-out_infinite]" />
        <span className="absolute inset-6 rounded-full border border-primary/15" />
        <m.div
          className="relative flex size-14 items-center justify-center rounded-2xl border bg-card text-primary shadow-lg shadow-primary/10"
          initial={{ scale: 0.6, rotate: -8, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 320, damping: 18, delay: 0.08 }}
        >
          <span className="absolute inset-0 rounded-2xl bg-gradient-to-br from-primary/10 to-transparent" />
          <Icon className="relative size-6" />
          <span className="absolute -top-1 -right-1 size-2.5 rounded-full bg-gold ring-2 ring-card" />
        </m.div>
      </div>
      <div className="grid max-w-md gap-1.5">
        <Title className="font-semibold text-base">{title}</Title>
        {description && <p className="text-muted-foreground text-sm">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>}
      {children}
    </m.div>
  )
}
