import type { PropertyMedia } from '@inmobiliaria/contracts'
import {
  AlertCircle,
  Clapperboard,
  History,
  Play,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import { formatTime } from '@/components/ui/video-player/format'
import { srcSetOf } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { type WhatsappChoice, WhatsappToggle } from '../assistant-media/whatsapp-toggle'
import { MediaModerationOverlay, previewSrc } from '../moderation-notice'
import type { DragHandle } from './sortable-grid'

/** Mosaicos del gestor: 2 / 3 / 4 columnas dentro del formulario. */
const MEDIA_TILE_SIZES = '(min-width: 1024px) 200px, (min-width: 640px) 30vw, 45vw'

const tileBar =
  'absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/65 to-transparent p-1.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100'
const tileButton =
  'flex size-8 items-center justify-center rounded-md bg-black/45 text-white transition-colors hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white'

export function ImageTile({
  url,
  media,
  index,
  handle,
  disabled,
  whatsapp,
  onCover,
  onRemove,
  onVersions,
}: {
  url: string
  media?: PropertyMedia
  index: number
  handle: DragHandle
  disabled?: boolean
  /** Casilla «Enviar por WhatsApp» (solo en el formulario). */
  whatsapp?: WhatsappChoice
  onCover: () => void
  onRemove: () => void
  /** Abrir las versiones hechas con IA (solo con la propiedad ya creada). */
  onVersions?: () => void
}) {
  const blocked = moderationBlocked(media)
  const aiEdited = media?.aiEdited === true && !blocked
  return (
    <>
      <img
        src={
          blocked
            ? (previewSrc(media?.moderation?.previewUrl) ?? undefined)
            : media?.variants.length
              ? url
              : (media?.thumbUrl ?? url)
        }
        srcSet={blocked ? undefined : srcSetOf(media?.variants)}
        sizes={MEDIA_TILE_SIZES}
        alt={`Foto ${index + 1}`}
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
      />
      <MediaModerationOverlay moderation={media?.moderation} />
      {whatsapp && !blocked && (
        <WhatsappToggle choice={whatsapp} name={`la foto ${index + 1}`} disabled={disabled} />
      )}
      {index === 0 && !blocked && (
        <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-gold px-2 py-0.5 font-semibold text-[0.65rem] text-gold-foreground shadow-sm">
          <Star className="size-3 fill-current" aria-hidden="true" />
          Portada
        </span>
      )}
      {aiEdited && <AiMark index={index} onClick={onVersions} />}
      <div className={tileBar}>
        {handle(`foto ${index + 1}`)}
        <span className="flex gap-1">
          {onVersions && !blocked && (
            <button
              type="button"
              onClick={onVersions}
              className={tileButton}
              aria-label={`Versiones de la foto ${index + 1}`}
              title="Versiones con IA"
            >
              <History className="size-4" />
            </button>
          )}
          {index > 0 && (
            <button
              type="button"
              onClick={onCover}
              disabled={disabled}
              className={tileButton}
              aria-label={`Usar la foto ${index + 1} como portada`}
              title="Usar como portada"
            >
              <Star className="size-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            className={cn(tileButton, 'hover:bg-destructive')}
            aria-label={`Quitar foto ${index + 1}`}
          >
            <Trash2 className="size-4" />
          </button>
        </span>
      </div>
    </>
  )
}

export function VideoTile({
  url,
  media,
  index,
  handle,
  disabled,
  localPreview,
  whatsapp,
  onPlay,
  onRetry,
  onRemove,
}: {
  url: string
  media?: PropertyMedia
  index: number
  handle: DragHandle
  disabled?: boolean
  localPreview: string | null
  /** Casilla «Enviar por WhatsApp» (solo videos listos). */
  whatsapp?: WhatsappChoice
  onPlay: (src: string, media?: PropertyMedia) => void
  onRetry: (m: PropertyMedia) => void
  onRemove: () => void
}) {
  const blocked = moderationBlocked(media)
  // Oculto por la moderación: no hay versión pública; la vista previa es privada.
  const status = blocked ? 'blocked' : (media?.status ?? 'ready')
  const poster = blocked
    ? previewSrc(media?.moderation?.previewUrl)
    : (media?.thumbUrl ?? media?.posterUrl ?? null)
  return (
    <>
      {poster ? (
        <img
          src={poster}
          srcSet={srcSetOf(media?.variants)}
          sizes={MEDIA_TILE_SIZES}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : status === 'ready' || localPreview ? (
        <video
          src={localPreview ?? url}
          muted
          playsInline
          preload="metadata"
          className="size-full object-cover"
        />
      ) : (
        <div className="grid size-full place-items-center text-muted-foreground">
          <Clapperboard className="size-8" aria-hidden="true" />
        </div>
      )}

      {status === 'ready' && (
        <button
          type="button"
          onClick={() => onPlay(url, media)}
          className="absolute inset-0 grid place-items-center bg-black/10 outline-none transition-colors hover:bg-black/25 focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:ring-inset"
          aria-label={`Ver video ${index + 1}`}
        >
          <span className="grid size-11 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/30 backdrop-blur-sm">
            <Play className="ml-0.5 size-5 fill-current" aria-hidden="true" />
          </span>
        </button>
      )}
      {status === 'ready' && media?.durationMs ? (
        <span className="pointer-events-none absolute top-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 font-medium text-[0.7rem] text-white tabular-nums">
          {formatTime(media.durationMs / 1000)}
        </span>
      ) : null}
      {status === 'processing' && (
        <div className="absolute inset-0 grid place-items-center bg-black/45 p-3 text-center text-white">
          <div className="grid w-full max-w-36 gap-1.5">
            <span className="font-medium text-xs">Procesando video…</span>
            <ProgressBar
              value={(media?.progress ?? 0) / 100}
              label={`Procesando video ${index + 1}`}
            />
            <span className="text-[0.7rem] text-white/80 tabular-nums">
              {media?.progress ?? 0} %
            </span>
          </div>
        </div>
      )}
      {status === 'failed' && media && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-3 text-center text-white">
          <div className="grid justify-items-center gap-1.5">
            <AlertCircle className="size-5" aria-hidden="true" />
            <span className="text-xs">{media.error ?? 'No se pudo procesar'}</span>
            <button
              type="button"
              onClick={() => onRetry(media)}
              className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" /> Reintentar
            </button>
          </div>
        </div>
      )}
      <MediaModerationOverlay moderation={media?.moderation} />
      {whatsapp && status === 'ready' && (
        <WhatsappToggle choice={whatsapp} name={`el video ${index + 1}`} disabled={disabled} />
      )}
      <div className={cn(tileBar, 'z-10')}>
        {handle(`video ${index + 1}`)}
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          className={cn(tileButton, 'hover:bg-destructive')}
          aria-label={`Quitar video ${index + 1}`}
        >
          <Trash2 className="size-4" />
        </button>
      </div>
    </>
  )
}

/** Marca «IA» de una foto editada o creada con IA (bajo «Portada» en la primera). */
function AiMark({ index, onClick }: { index: number; onClick?: () => void }) {
  const cls = cn(
    'absolute left-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 font-semibold text-[0.65rem] text-white ring-1 ring-white/20 backdrop-blur-sm',
    index === 0 ? 'top-8' : 'top-2',
  )
  const body = (
    <>
      <Sparkles className="size-3" aria-hidden="true" />
      IA
    </>
  )
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        cls,
        'transition-colors hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
      )}
      aria-label={`Foto ${index + 1} editada con IA: ver versiones`}
      title="Editada con IA: ver versiones"
    >
      {body}
    </button>
  ) : (
    <span className={cls} title="Editada con IA">
      {body}
      <span className="sr-only">: foto editada con IA</span>
    </span>
  )
}

/** ¿Está oculto? (contenido adulto o la plataforma lo ocultó: sin versión pública). */
function moderationBlocked(media?: PropertyMedia): boolean {
  return media?.moderation?.status === 'rejected'
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      className="h-1.5 overflow-hidden rounded-full bg-white/30"
    >
      <div
        className="h-full origin-left rounded-full bg-primary transition-transform duration-300 motion-reduce:transition-none"
        style={{ transform: `scaleX(${Math.max(0.03, Math.min(1, value))})` }}
      />
    </div>
  )
}
