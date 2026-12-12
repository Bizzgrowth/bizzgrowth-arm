import { AlertCircle, Loader2, Play, RotateCcw, RotateCw } from 'lucide-react'
import { cn } from '@/lib/utils'

/* Capas sobre el video: indicador de doble toque (±10 s) y estado central (error, botón de
 * reproducir en pausa o carga). */

export function SeekHintOverlay({ side }: { side: 'left' | 'right' }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-y-0 flex w-1/3 items-center justify-center bg-white/10 motion-safe:animate-fade-in',
        side === 'left' ? 'left-0 rounded-r-[50%]' : 'right-0 rounded-l-[50%]',
      )}
    >
      <span className="flex items-center gap-1 rounded-full bg-black/50 px-3 py-1.5 font-medium text-sm">
        {side === 'left' ? <RotateCcw className="size-4" /> : <RotateCw className="size-4" />}
        10 s
      </span>
    </div>
  )
}

export function CenterOverlay({
  failed,
  paused,
  waiting,
  title,
  onRetry,
  onToggle,
}: {
  failed: boolean
  paused: boolean
  waiting: boolean
  title: string
  onRetry: () => void
  onToggle: () => void
}) {
  if (failed) {
    return (
      <div className="absolute inset-0 grid place-items-center bg-black/70 p-4 text-center">
        <div className="grid justify-items-center gap-3">
          <AlertCircle className="size-8 text-white/80" aria-hidden="true" />
          <p className="text-sm text-white/90">No se pudo reproducir el video.</p>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full bg-white/15 px-4 py-2 font-medium text-sm outline-none transition-colors hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white/80"
          >
            Reintentar
          </button>
        </div>
      </div>
    )
  }
  return (
    <>
      {paused && (
        <button
          type="button"
          onClick={onToggle}
          aria-label={`Reproducir ${title}`}
          className="absolute top-1/2 left-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/45 shadow-xl ring-1 ring-white/25 backdrop-blur-md outline-none transition-[background-color,scale] duration-200 ease-(--ease-spring) hover:scale-105 hover:bg-primary/85 focus-visible:ring-[3px] focus-visible:ring-white/80 active:scale-95 motion-reduce:transition-none sm:size-[4.5rem]"
        >
          <Play className="ml-1 size-7 fill-current sm:size-8" aria-hidden="true" />
        </button>
      )}
      {waiting && !paused && (
        <Loader2
          className="pointer-events-none absolute top-1/2 left-1/2 size-10 -translate-x-1/2 -translate-y-1/2 animate-spin text-white/90 motion-reduce:animate-none"
          aria-label="Cargando"
        />
      )}
    </>
  )
}
