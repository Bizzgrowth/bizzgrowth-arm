import type { ModerationFlag, ModerationTenantRef } from '@inmobiliaria/contracts'
import { Clapperboard, Eye, EyeOff, ImageIcon, SearchX } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { API_BASE } from '@/lib/env'
import { cn } from '@/lib/utils'
import type { ModerationSearch } from '../../search'

/* Piezas compartidas de la moderación (cola y ficha): rutas de medios, inmobiliaria, vista
 * previa difuminada, barra del clasificador y error de la cola. */

/** Rutas privadas de la API (`/platform/…`, `/v1/…`) → con el prefijo del cliente. */
export const mediaSrc = (url: string | null | undefined) =>
  !url ? null : url.startsWith('/platform/') || url.startsWith('/v1/') ? `${API_BASE}${url}` : url

export const SEVERITY_STYLE: Record<ModerationFlag['severity'], string> = {
  block: 'bg-destructive/10 text-destructive',
  warning: 'bg-warning/18 text-warning-foreground dark:text-warning',
  info: 'bg-muted text-muted-foreground',
}

/** Inmobiliaria dueña del contenido. */
export function TenantChip({ tenant }: { tenant: ModerationTenantRef }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      <span className="truncate font-medium text-foreground">{tenant.name}</span>
    </span>
  )
}

/**
 * Vista previa que puede tener contenido explícito: se muestra DIFUMINADA hasta que el
 * moderador decide verla (y la vuelve a ocultar).
 */
export function SensitivePreview({
  src,
  alt,
  sensitive,
  kind = 'image',
  revealable = true,
  className,
}: {
  src: string | null
  alt: string
  sensitive: boolean
  kind?: 'image' | 'video'
  /** false = siempre difuminada (miniatura dentro de una fila clicable). */
  revealable?: boolean
  className?: string
}) {
  const [revealed, setRevealed] = useState(false)
  const hidden = sensitive && !revealed
  return (
    <div className={cn('group/preview relative overflow-hidden bg-muted', className)}>
      {src ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className={cn(
            'size-full object-cover transition-[filter,scale] duration-300',
            hidden && 'scale-110 blur-xl',
          )}
        />
      ) : (
        <div className="grid size-full place-items-center text-muted-foreground">
          {kind === 'video' ? (
            <Clapperboard className="size-6" aria-hidden="true" />
          ) : (
            <ImageIcon className="size-6" aria-hidden="true" />
          )}
        </div>
      )}
      {sensitive && src && revealable && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setRevealed((v) => !v)
          }}
          aria-pressed={revealed}
          className={cn(
            'absolute inset-0 grid place-items-center text-white outline-none',
            'focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:ring-inset',
            hidden ? 'bg-black/25' : 'opacity-0 hover:opacity-100 focus-visible:opacity-100',
          )}
        >
          <span className="inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 font-medium text-xs backdrop-blur-sm">
            {hidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            {hidden ? 'Mostrar' : 'Ocultar'}
          </span>
        </button>
      )}
    </div>
  )
}

/** Barra de probabilidad del clasificador. */
export function ScoreBar({ score }: { score: number | null }) {
  if (score === null) {
    return <span className="text-muted-foreground text-xs">Sin análisis automático</span>
  }
  const pct = Math.round(score * 100)
  return (
    <span className="grid gap-1">
      <span className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">Contenido adulto (modelo)</span>
        <span className="font-semibold tabular-nums">{pct} %</span>
      </span>
      <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            'block h-full rounded-full',
            score >= 0.8 ? 'bg-destructive' : score >= 0.4 ? 'bg-warning' : 'bg-success',
          )}
          style={{ width: `${Math.max(3, pct)}%` }}
        />
      </span>
    </span>
  )
}

export type SetSearch = (patch: Partial<ModerationSearch>, resetPage?: boolean) => void

export function QueueError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <Card className="py-0">
      <EmptyState
        icon={SearchX}
        title="No se pudo cargar la cola"
        description={message}
        actions={
          <Button variant="outline" onClick={retry}>
            Reintentar
          </Button>
        }
      />
    </Card>
  )
}
