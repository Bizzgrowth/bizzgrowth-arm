import { m } from 'motion/react'
import { type ReactNode, useId } from 'react'
import { cn } from '@/lib/utils'
import { slideUp } from '@/motion/presets'

/**
 * Tarjeta base de las secciones del dashboard: título, descripción, acción opcional a la derecha
 * y contenido. Entra con `slideUp` dentro de un `staggerContainer`. Es una región con el nombre
 * de su título (`aria-labelledby`): lectores de pantalla y pruebas la encuentran por nombre.
 */
export function Panel({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
  stackAction = false,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  /** Con un `action` ancho: en un panel angosto baja debajo del título en vez de recortarlo. */
  stackAction?: boolean
}) {
  const titleId = useId()
  return (
    <m.section
      variants={slideUp}
      aria-labelledby={titleId}
      className={cn(
        '@container flex min-w-0 flex-col rounded-2xl border bg-card text-card-foreground shadow-xs',
        className,
      )}
    >
      <header
        className={cn(
          'flex items-start justify-between gap-3 px-5 pt-5',
          stackAction && 'flex-col @md:flex-row',
        )}
      >
        <div className="grid min-w-0 gap-0.5">
          <h2 id={titleId} className="truncate font-display font-semibold text-base leading-tight">
            {title}
          </h2>
          {description && (
            <p className="text-pretty text-muted-foreground text-xs sm:text-sm">{description}</p>
          )}
        </div>
        {action && (
          <div
            className={cn('-mt-1 -mr-2 shrink-0', stackAction && 'mr-0 mt-0 @md:-mt-1 @md:-mr-2')}
          >
            {action}
          </div>
        )}
      </header>
      <div className={cn('flex-1 px-5 pt-4 pb-5', bodyClassName)}>{children}</div>
    </m.section>
  )
}

/** Fila esqueleto para listas (avatar + dos líneas). */
export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="grid gap-3" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <li key={i} className="flex items-center gap-3">
          <span className="skeleton-surface size-9 rounded-full" />
          <span className="grid flex-1 gap-1.5">
            <span className="skeleton-surface h-3.5 w-3/5 rounded" />
            <span className="skeleton-surface h-3 w-2/5 rounded" />
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Estado vacío compacto dentro de una tarjeta. */
export function PanelEmpty({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 text-balance text-center text-muted-foreground text-sm">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted [&>svg]:size-5">
        {icon}
      </span>
      {text}
    </div>
  )
}
