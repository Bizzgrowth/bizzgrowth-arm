import { Clapperboard, FileImage, Pause, Play, RotateCcw, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatBytes } from '@/components/shared/formatters'
import { cn } from '@/lib/utils'
import type { UploadItem, useMediaUploads } from '../../use-media-uploads'

/* Mosaico de una subida en curso: progreso real, velocidad, tiempo restante y acciones. */

/** "≈ 3 min" restante a partir de la velocidad medida. */
function remaining(item: UploadItem): string | null {
  if (!item.speed || item.speed < 1) return null
  const secs = (item.total - item.sent) / item.speed
  if (!Number.isFinite(secs) || secs < 1) return null
  if (secs < 60) return `${Math.ceil(secs)} s`
  if (secs < 3600) return `${Math.ceil(secs / 60)} min`
  return `${Math.floor(secs / 3600)} h ${Math.ceil((secs % 3600) / 60)} min`
}

function statusText(item: UploadItem): string {
  const pct = item.total ? Math.floor((item.sent / item.total) * 100) : 0
  switch (item.state) {
    case 'queued':
      return 'En cola'
    case 'paused':
      return `En pausa · ${pct} %`
    case 'retrying':
      return `Reconectando${item.attempt ? ` (intento ${item.attempt})` : ''}…`
    case 'finishing':
      return 'Registrando…'
    case 'processing':
      return 'Optimizando foto…'
    case 'error':
      return item.error ?? 'Error'
    default: {
      const eta = remaining(item)
      return `${pct} %${item.speed ? ` · ${formatBytes(item.speed)}/s` : ''}${eta ? ` · ≈ ${eta}` : ''}`
    }
  }
}

export function UploadTile({
  item,
  actions,
}: {
  item: UploadItem
  actions: Pick<ReturnType<typeof useMediaUploads>, 'pause' | 'resume' | 'cancel' | 'retry'>
}) {
  const fraction = item.total ? item.sent / item.total : 0
  const canPause = item.state === 'uploading' || item.state === 'retrying'
  const isError = item.state === 'error'
  return (
    <li
      className="relative aspect-[4/3] animate-fade-in overflow-hidden rounded-xl border bg-muted"
      aria-label={`Subiendo ${item.file.name}`}
    >
      {item.preview ? (
        item.kind === 'image' ? (
          <img src={item.preview} alt="" className="size-full object-cover opacity-60" />
        ) : (
          <video
            src={item.preview}
            muted
            playsInline
            preload="metadata"
            className="size-full object-cover opacity-60"
          />
        )
      ) : (
        <div className="grid size-full place-items-center gap-1 p-3 text-center text-muted-foreground">
          {item.kind === 'image' ? (
            <FileImage className="size-7" aria-hidden="true" />
          ) : (
            <Clapperboard className="size-7" aria-hidden="true" />
          )}
        </div>
      )}
      <div className="absolute inset-x-2 top-2 truncate rounded-md bg-card/90 px-2 py-0.5 text-[0.7rem] shadow-sm">
        {item.file.name} · {formatBytes(item.total)}
      </div>
      <div className="absolute inset-x-2 bottom-2 grid gap-1.5 rounded-lg bg-card/95 p-2 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span
            className={cn(
              'min-w-0 truncate text-[0.7rem] tabular-nums',
              isError ? 'text-destructive' : 'text-muted-foreground',
            )}
            title={statusText(item)}
          >
            {statusText(item)}
          </span>
          <span className="flex shrink-0 gap-0.5">
            {canPause && (
              <TileAction label={`Pausar ${item.file.name}`} onClick={() => actions.pause(item.id)}>
                <Pause className="size-3.5" />
              </TileAction>
            )}
            {item.state === 'paused' && (
              <TileAction
                label={`Continuar ${item.file.name}`}
                onClick={() => actions.resume(item.id)}
              >
                <Play className="size-3.5" />
              </TileAction>
            )}
            {isError && (
              <TileAction
                label={`Reintentar ${item.file.name}`}
                onClick={() => actions.retry(item.id)}
              >
                <RotateCcw className="size-3.5" />
              </TileAction>
            )}
            {item.state !== 'finishing' && (
              <TileAction
                label={`Cancelar ${item.file.name}`}
                onClick={() => actions.cancel(item.id)}
              >
                <X className="size-3.5" />
              </TileAction>
            )}
          </span>
        </div>
        {!isError && (
          <div
            role="progressbar"
            aria-label={`Progreso de ${item.file.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fraction * 100)}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                'h-full origin-left rounded-full transition-transform duration-200 motion-reduce:transition-none',
                item.state === 'processing' || item.state === 'finishing'
                  ? 'animate-pulse bg-gold motion-reduce:animate-none'
                  : item.state === 'paused'
                    ? 'bg-muted-foreground'
                    : 'bg-primary',
              )}
              style={{ transform: `scaleX(${Math.max(0.03, fraction)})` }}
            />
          </div>
        )}
      </div>
    </li>
  )
}

function TileAction({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="grid size-6 place-items-center rounded hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  )
}
