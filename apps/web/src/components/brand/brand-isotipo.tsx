import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { INK_CLASSES } from './brand-ink'
import {
  APP_ICON,
  type BrandPart,
  fitTransform,
  ISO_GRID,
  ISOTIPO_BBOX,
  ISOTIPO_PARTS,
  ISOTIPO_SMALL_BBOX,
  ISOTIPO_SMALL_MAX,
  ISOTIPO_SMALL_PARTS,
} from './geometry'

/**
 * - `color`: ícono de app: baldosa azul de marca con el edificio en versión oscura (avatar, favicon).
 * - `plain`: solo el edificio con sus colores; en modo oscuro pasa a la versión oscura.
 * - `white`: solo el edificio en blanco (negativo: sobre fotos o fondos oscuros de marca).
 * - `mono`: solo el edificio en `currentColor` (una tinta: sellos, marcas de agua, impresión).
 */
export type BrandVariant = 'color' | 'plain' | 'white' | 'mono'

export interface BrandIsotipoProps extends Omit<ComponentProps<'svg'>, 'children' | 'width'> {
  /** Lado en px (número) o cualquier longitud CSS. Por defecto 36. */
  size?: number | string
  variant?: BrandVariant
  /**
   * `full`: el edificio del logo con ventanas; `simple`: versión simplificada para tamaños
   * pequeños. Por defecto `auto`: simplificado por debajo de 40 px (o si `size` no es numérico, el
   * completo).
   */
  detail?: 'auto' | 'full' | 'simple'
  /** Nombre accesible. Sin título el isotipo es decorativo (`aria-hidden`). */
  title?: string
}

const viewBoxOf = ([x0, y0, x1, y1]: readonly [number, number, number, number]) =>
  `${x0} ${y0} ${x1 - x0} ${y1 - y0}`

function Parts({ parts, classes }: { parts: BrandPart[]; classes: Record<string, string> }) {
  return parts.map((p) => (
    <path
      key={`${p.role}-${p.ink}`}
      d={p.d}
      fillRule={p.evenOdd ? 'evenodd' : undefined}
      className={classes[p.ink]}
    />
  ))
}

/** Isotipo de Bizzgrowth ARM (el edificio del logo). SVG en línea, nítido desde 16 px. */
export function BrandIsotipo({
  size = 36,
  variant = 'color',
  detail = 'auto',
  title,
  className,
  ...props
}: BrandIsotipoProps) {
  const simple =
    detail === 'simple' ||
    (detail === 'auto' && typeof size === 'number' && size < ISOTIPO_SMALL_MAX)
  const parts = simple ? ISOTIPO_SMALL_PARTS : ISOTIPO_PARTS
  const bbox = simple ? ISOTIPO_SMALL_BBOX : ISOTIPO_BBOX
  const tile = variant === 'color'
  return (
    <svg
      viewBox={tile ? `0 0 ${ISO_GRID} ${ISO_GRID}` : viewBoxOf(bbox)}
      width={size}
      height={size}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      className={cn('shrink-0', className)}
      {...props}
    >
      {title && <title>{title}</title>}
      {tile ? (
        <>
          <rect width={ISO_GRID} height={ISO_GRID} rx={APP_ICON.radius} fill="#1c3259" />
          <g transform={fitTransform(bbox, simple ? APP_ICON.smallScale : APP_ICON.scale)}>
            <Parts parts={parts} classes={INK_CLASSES.dark} />
          </g>
        </>
      ) : (
        <Parts parts={parts} classes={INK_CLASSES[variant === 'plain' ? 'color' : variant]} />
      )}
    </svg>
  )
}
