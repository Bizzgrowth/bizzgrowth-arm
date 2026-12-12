import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { INK_CLASSES } from './brand-ink'
import { BRAND_LOCKUPS, BRAND_NAME, type BrandLayout } from './geometry'

/**
 * - `color`: colores del logo original; en modo oscuro, la versión oscura (se adapta al tema).
 * - `dark`: versión para fondos oscuros SIEMPRE (blanco, verde y gris aclarados).
 * - `white`: negativo, todo en blanco (sobre fotografía).
 * - `mono`: una tinta, todo en `currentColor`.
 */
export type BrandLogoVariant = 'color' | 'dark' | 'white' | 'mono'

/** Tamaños con nombre → alto en px de la composición. */
const HEIGHTS = { xs: 20, sm: 28, md: 34, lg: 64, xl: 88 } as const
export type BrandLogoSize = keyof typeof HEIGHTS

/**
 * Por debajo de este alto «BIZZGROWTH» bajo «ARM» deja de leerse (mayúsculas < 5 px): se
 * usa la versión en una línea.
 */
export const MIN_STACKED_HEIGHT = 56

export interface BrandLogoProps
  extends Omit<ComponentProps<'svg'>, 'children' | 'height' | 'width'> {
  /**
   * `horizontal` / `vertical` (el logo completo, apilado y centrado), `line` (una línea, para
   * cabeceras bajas) o `auto` (completo si el alto lo permite; si no, una línea).
   */
  layout?: Exclude<BrandLayout, 'isotipo' | 'wordmark' | 'wordmark-line'> | 'auto'
  variant?: BrandLogoVariant
  /** Alto con nombre o en px. */
  size?: BrandLogoSize | number
}

/** Logo de Bizzgrowth ARM (edificio + «ARM» + descriptor). Accesible como imagen «Bizzgrowth ARM». */
export function BrandLogo({
  layout = 'auto',
  variant = 'color',
  size = 'md',
  className,
  ...props
}: BrandLogoProps) {
  const height = typeof size === 'number' ? size : HEIGHTS[size]
  const resolved =
    layout === 'auto' ? (height >= MIN_STACKED_HEIGHT ? 'horizontal' : 'line') : layout
  return (
    <BrandSvg
      layout={resolved}
      variant={variant}
      height={height}
      className={className}
      {...props}
    />
  )
}

/**
 * Logotipo: el edificio con «ARM» o, con `line`, el monograma y «BIZZGROWTH» en una línea.
 */
export function BrandWordmark({
  line = false,
  variant = 'color',
  size = 'md',
  className,
  ...props
}: Omit<BrandLogoProps, 'layout'> & { line?: boolean }) {
  const height = typeof size === 'number' ? size : HEIGHTS[size]
  return (
    <BrandSvg
      layout={line ? 'wordmark-line' : 'wordmark'}
      variant={variant}
      height={height}
      className={className}
      {...props}
    />
  )
}

function BrandSvg({
  layout,
  variant,
  height,
  className,
  ...props
}: Omit<ComponentProps<'svg'>, 'children' | 'height' | 'width'> & {
  layout: BrandLayout
  variant: BrandLogoVariant
  height: number
}) {
  const { viewBox, parts } = BRAND_LOCKUPS[layout]
  const [, , w, h] = viewBox
  const ink = INK_CLASSES[variant]
  return (
    <svg
      viewBox={viewBox.join(' ')}
      height={height}
      width={Math.round((height * w * 100) / h) / 100}
      role="img"
      aria-label={BRAND_NAME}
      focusable="false"
      className={cn('shrink-0', className)}
      {...props}
    >
      {parts.map((p) => (
        <path
          key={`${p.role}-${p.ink}`}
          d={p.d}
          transform={p.transform || undefined}
          fillRule={p.evenOdd ? 'evenodd' : undefined}
          className={ink[p.ink]}
        />
      ))}
    </svg>
  )
}
