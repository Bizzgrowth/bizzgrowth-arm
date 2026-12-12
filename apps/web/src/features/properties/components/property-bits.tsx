import type { Property, PropertyStatus } from '@inmobiliaria/contracts'
import { Check, House } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { SimpleTooltip } from '@/components/ui/tooltip'
import { OPERATION_LABELS, PROPERTY_STATUS_LABELS } from '@/lib/labels'
import type { ResponsiveImage } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import type { CompletenessResult } from '../completeness'

/**
 * Imagen con carga diferida, aparición suave y respaldo si no hay foto o falla. Con `image`
 * (versiones por ancho) el navegador elige según `sizes`; `priority` solo para la imagen más
 * grande visible al cargar (LCP): descarga inmediata y prioridad alta.
 */
export function CoverImage({
  src,
  image,
  sizes,
  alt,
  className,
  imgClassName,
  eager = false,
  priority = false,
}: {
  src?: string | null
  image?: ResponsiveImage | null
  /** Ancho en pantalla para elegir la versión (ver `IMAGE_SIZES`). */
  sizes?: string
  alt: string
  className?: string
  imgClassName?: string
  eager?: boolean
  priority?: boolean
}) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const url = image?.src ?? src
  const show = url && !failed
  return (
    <div className={cn('relative overflow-hidden bg-muted', className)}>
      {!loaded && show && <div className="skeleton-surface absolute inset-0" aria-hidden="true" />}
      {show ? (
        <img
          src={url}
          srcSet={image?.srcSet}
          sizes={image?.srcSet ? sizes : undefined}
          width={image?.width}
          height={image?.height}
          alt={alt}
          loading={eager || priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={cn(
            'size-full object-cover transition-[opacity,scale] duration-500 ease-(--ease-out-expo)',
            loaded ? 'opacity-100' : 'opacity-0',
            imgClassName,
          )}
        />
      ) : (
        <div className="flex size-full items-center justify-center bg-gradient-to-br from-primary/10 via-muted to-gold/15 text-primary/50">
          <House className="size-8" aria-hidden="true" />
          <span className="sr-only">Sin foto</span>
        </div>
      )}
    </div>
  )
}

const STATUS_VARIANT: Record<
  PropertyStatus,
  'success' | 'warning' | 'secondary' | 'gold' | 'soft'
> = {
  active: 'success',
  reserved: 'warning',
  inactive: 'secondary',
  sold: 'gold',
  rented: 'soft',
}

export function PropertyStatusBadge({
  status,
  className,
}: {
  status: PropertyStatus
  className?: string
}) {
  return (
    <Badge variant={STATUS_VARIANT[status]} className={className}>
      <span
        className={cn(
          'size-1.5 rounded-full bg-current',
          status === 'active' && 'animate-pulse motion-reduce:animate-none',
        )}
        aria-hidden="true"
      />
      {PROPERTY_STATUS_LABELS[status]}
    </Badge>
  )
}

/** "Venta", "Arriendo" o "Venta y arriendo". */
export function operationLabel(p: Pick<Property, 'operationType' | 'isForSale' | 'isForRent'>) {
  if (p.isForSale && p.isForRent) return 'Venta y arriendo'
  return OPERATION_LABELS[p.operationType]
}

/** Anillo de completitud (SVG) con el detalle de lo que falta en un tooltip. */
export function CompletenessRing({
  result,
  size = 28,
  className,
}: {
  result: CompletenessResult
  size?: number
  className?: string
}) {
  const r = (size - 4) / 2
  const c = 2 * Math.PI * r
  const tone = result.complete
    ? 'text-success'
    : result.percent >= 60
      ? 'text-warning'
      : 'text-destructive'
  const label = result.complete
    ? 'Lista para publicar'
    : `Completa al ${result.percent}%. Falta: ${result.missing.join(', ')}`
  return (
    <SimpleTooltip label={label}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          'relative inline-flex shrink-0 cursor-help items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={3}
            className="stroke-muted"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={3}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - result.percent / 100)}
            className={cn(
              'stroke-current transition-[stroke-dashoffset] duration-700 ease-(--ease-out-expo)',
              tone,
            )}
          />
        </svg>
        {result.complete ? (
          <Check className="absolute size-[45%] text-success" strokeWidth={3} aria-hidden="true" />
        ) : (
          <span className="absolute font-semibold text-[0.55rem] tabular-nums">
            {result.percent}
          </span>
        )}
      </button>
    </SimpleTooltip>
  )
}
