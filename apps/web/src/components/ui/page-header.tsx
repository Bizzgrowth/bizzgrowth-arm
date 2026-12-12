import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { staggerContainer, staggerItem } from '@/motion/presets'

/**
 * Cabecera de página: título, descripción y acciones (entran escalonados).
 *
 * En los listados el botón principal ("Nuevo …") va en `DataToolbar` (`primary`), en la misma
 * línea que búsqueda, filtros, orden y vista; aquí `actions` queda para indicadores de estado
 * ("En vivo") o para páginas sin listado (Dashboard, detalles, formularios).
 */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  leading,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** Texto pequeño sobre el título (p. ej. sección o estado). */
  eyebrow?: ReactNode
  /** Imagen a la izquierda del título (la foto del contacto en el detalle del lead). */
  leading?: ReactNode
  className?: string
}) {
  const text = (
    <div className="grid min-w-0 gap-1.5 sm:flex-[1_1_24rem]">
      {eyebrow && (
        <m.div
          variants={staggerItem}
          className="font-medium text-primary text-xs uppercase tracking-wider"
        >
          {eyebrow}
        </m.div>
      )}
      <m.h1
        variants={staggerItem}
        className={cn(
          'font-bold text-2xl text-foreground tracking-tight sm:text-3xl',
          // Con imagen al lado el título tiene menos ancho: hasta 2 líneas antes de recortar.
          leading ? 'line-clamp-2 break-words' : 'truncate',
        )}
      >
        {title}
      </m.h1>
      {description && (
        <m.p
          variants={staggerItem}
          className="max-w-2xl text-muted-foreground text-sm sm:text-base"
        >
          {description}
        </m.p>
      )}
    </div>
  )
  return (
    <m.header
      variants={staggerContainer(0.06)}
      initial="hidden"
      animate="visible"
      // Sin espacio para título y acciones en una fila, las acciones bajan (no se recorta el título:
      // "Ricardo Hena…" a 1024 px con el menú abierto).
      className={cn(
        'flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between',
        className,
      )}
    >
      {leading ? (
        <div className="flex min-w-0 items-center gap-4 sm:flex-[1_1_24rem]">
          <m.div variants={staggerItem} className="shrink-0">
            {leading}
          </m.div>
          {text}
        </div>
      ) : (
        text
      )}
      {actions && (
        <m.div variants={staggerItem} className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </m.div>
      )}
    </m.header>
  )
}
