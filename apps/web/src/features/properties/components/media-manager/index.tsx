import {
  PROPERTY_IMAGE_FORMATS_LABEL,
  PROPERTY_IMAGE_MAX_BYTES,
  PROPERTY_MAX_IMAGES,
  PROPERTY_MAX_VIDEOS,
  PROPERTY_MEDIA_ACCEPT,
  PROPERTY_VIDEO_FORMATS_LABEL,
  PROPERTY_VIDEO_MAX_BYTES,
  type PropertyMedia,
} from '@inmobiliaria/contracts'
import { AlertCircle, Clapperboard, ImagePlus, X } from 'lucide-react'
import { type DragEvent, type ReactNode, useEffect, useId, useState } from 'react'
import { formatBytes } from '@/components/shared/formatters'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { VideoPlayer } from '@/components/ui/video-player'
import { cn } from '@/lib/utils'
import { useMediaUploads } from '../../use-media-uploads'
import { AssistantMediaPanel } from '../assistant-media/assistant-media-panel'
import { toggleSelection } from '../assistant-media/selection'
import type { WhatsappChoice } from '../assistant-media/whatsapp-toggle'
import { ImageTile, VideoTile } from './media-tiles'
import { PhotoVersionsDialog } from './photo-versions-dialog'
import { SortableGrid, SortableTile } from './sortable-grid'
import { UploadTile } from './upload-tile'

/**
 * Gestor de fotos y videos del formulario: una sola zona para arrastrar ambos, subida
 * reanudable con progreso real (velocidad y tiempo restante), pausa, cancelar y reintento;
 * orden por arrastre (ratón, táctil y teclado), elegir portada, vista previa de videos con el
 * reproductor propio y estado del procesamiento en el servidor.
 */
export function MediaManager({
  images,
  videos,
  onImagesChange,
  onVideosChange,
  initialMedia,
  minRecommended,
  disabled,
  onBusyChange,
  assistant,
  propertyId,
}: {
  images: string[]
  videos: string[]
  onImagesChange: (urls: string[]) => void
  onVideosChange: (urls: string[]) => void
  initialMedia?: PropertyMedia[]
  minRecommended?: number
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
  /** Fotos que el asistente puede enviar por WhatsApp (casillas + panel de orden). */
  assistant?: Omit<Parameters<typeof AssistantMediaPanel>[0], 'images' | 'meta'>
  /** Propiedad ya creada → «Versiones» de cada foto (hechas con IA por el copiloto). */
  propertyId?: string
}) {
  const [versionsOf, setVersionsOf] = useState<{ url: string; index: number } | null>(null)
  const up = useMediaUploads({ images, videos, onImagesChange, onVideosChange, initialMedia })
  const inputId = useId()
  const [dragOver, setDragOver] = useState(false)
  const [preview, setPreview] = useState<{
    src: string
    media?: PropertyMedia
    title: string
  } | null>(null)

  useEffect(() => onBusyChange?.(up.busy), [up.busy, onBusyChange])

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault()
    setDragOver(false)
    if (!disabled && e.dataTransfer.files.length) up.addFiles(e.dataTransfer.files)
  }

  const choice = (url: string): WhatsappChoice | undefined =>
    assistant && {
      position: assistant.value.indexOf(url) + 1,
      full: assistant.value.length >= assistant.limit.max,
      max: assistant.limit.max,
      onToggle: () =>
        assistant.onChange(toggleSelection(assistant.value, url, assistant.limit.max)),
    }

  const imageUploads = up.items.filter((i) => i.kind === 'image')
  const videoUploads = up.items.filter((i) => i.kind === 'video')

  return (
    <div className="grid gap-4">
      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-[border-color,background-color,scale] duration-200 motion-reduce:transition-none',
          'hover:border-primary/40 hover:bg-primary/[0.03] focus-within:border-primary/50',
          dragOver && 'scale-[1.01] border-primary bg-primary/6',
          disabled && 'pointer-events-none opacity-60',
        )}
      >
        <span className="flex items-center gap-2 text-primary">
          <span className="flex size-11 items-center justify-center rounded-full bg-primary/10">
            <ImagePlus className="size-5" aria-hidden="true" />
          </span>
          <span className="flex size-11 items-center justify-center rounded-full bg-gold/15 text-gold-foreground dark:text-gold">
            <Clapperboard className="size-5" aria-hidden="true" />
          </span>
        </span>
        <span className="font-medium text-sm">
          {dragOver ? 'Suelta para subir' : 'Arrastra fotos y videos aquí o haz clic para elegir'}
        </span>
        <span className="max-w-xl text-muted-foreground text-xs">
          Fotos: {PROPERTY_IMAGE_FORMATS_LABEL}, hasta {formatBytes(PROPERTY_IMAGE_MAX_BYTES)}.
          Videos: {PROPERTY_VIDEO_FORMATS_LABEL}, hasta {formatBytes(PROPERTY_VIDEO_MAX_BYTES)}. Las
          subidas se reanudan solas si se corta la conexión.
        </span>
        <input
          id={inputId}
          type="file"
          multiple
          accept={PROPERTY_MEDIA_ACCEPT}
          className="sr-only"
          disabled={disabled}
          onChange={(e) => {
            if (e.target.files) up.addFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </label>

      <p className="sr-only" aria-live="polite">
        {up.announcement}
      </p>

      {up.rejections.length > 0 && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg bg-destructive/8 p-3 text-destructive text-xs"
        >
          <ul className="grid gap-1">
            {up.rejections.map((r) => (
              <li key={r} className="flex items-center gap-1.5">
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                {r}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={up.clearRejections}
            className="rounded p-0.5 hover:bg-destructive/10"
            aria-label="Cerrar avisos"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <MediaSection
        title="Fotos"
        count={images.length}
        max={PROPERTY_MAX_IMAGES}
        hint={
          minRecommended !== undefined && images.length < minRecommended
            ? `Recomendado: mínimo ${minRecommended} fotos para publicar (${images.length}/${minRecommended}).`
            : 'La primera foto es la portada. Arrastra para reordenar.'
        }
      >
        <SortableGrid
          ids={images}
          onReorder={onImagesChange}
          disabled={disabled}
          label="Fotos cargadas"
        >
          {images.map((url, i) => (
            <SortableTile key={url} id={url} disabled={disabled} label={`foto ${i + 1}`}>
              {(handle) => (
                <ImageTile
                  url={url}
                  media={up.meta.get(url)}
                  index={i}
                  handle={handle}
                  disabled={disabled}
                  whatsapp={choice(url)}
                  onCover={() => onImagesChange([url, ...images.filter((u) => u !== url)])}
                  onRemove={() => {
                    onImagesChange(images.filter((u) => u !== url))
                    up.released(url)
                  }}
                  onVersions={propertyId ? () => setVersionsOf({ url, index: i }) : undefined}
                />
              )}
            </SortableTile>
          ))}
          {imageUploads.map((it) => (
            <UploadTile key={it.id} item={it} actions={up} />
          ))}
        </SortableGrid>
      </MediaSection>

      <MediaSection
        title="Videos"
        count={videos.length}
        max={PROPERTY_MAX_VIDEOS}
        hint="Se convierten a MP4 optimizado (hasta 1080p) para verse bien en cualquier dispositivo y por WhatsApp."
      >
        <SortableGrid
          ids={videos}
          onReorder={onVideosChange}
          disabled={disabled}
          label="Videos cargados"
        >
          {videos.map((url, i) => (
            <SortableTile key={url} id={url} disabled={disabled} label={`video ${i + 1}`}>
              {(handle) => (
                <VideoTile
                  url={url}
                  media={up.meta.get(url)}
                  index={i}
                  handle={handle}
                  disabled={disabled}
                  localPreview={null}
                  whatsapp={choice(url)}
                  onPlay={(src, media) => setPreview({ src, media, title: `Video ${i + 1}` })}
                  onRetry={(m) => void up.retryMedia(m)}
                  onRemove={() => {
                    onVideosChange(videos.filter((u) => u !== url))
                    up.released(url)
                  }}
                />
              )}
            </SortableTile>
          ))}
          {videoUploads.map((it) => (
            <UploadTile key={it.id} item={it} actions={up} />
          ))}
        </SortableGrid>
      </MediaSection>

      {assistant && <AssistantMediaPanel {...assistant} images={images} meta={up.meta} />}

      {propertyId && (
        <PhotoVersionsDialog
          propertyId={propertyId}
          url={versionsOf?.url ?? null}
          index={versionsOf?.index ?? 0}
          onOpenChange={(o) => !o && setVersionsOf(null)}
        />
      )}

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-4xl gap-3 p-3 sm:p-4">
          <DialogTitle className="text-sm">{preview?.title ?? 'Video'}</DialogTitle>
          {preview && (
            <VideoPlayer
              src={preview.src}
              hlsSrc={preview.media?.hlsUrl}
              poster={preview.media?.posterUrl}
              posterVariants={preview.media?.variants}
              posterSizes="(min-width: 640px) 32rem, 100vw"
              title={preview.title}
              autoPlay
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function MediaSection({
  title,
  count,
  max,
  hint,
  children,
}: {
  title: string
  count: number
  max: number
  hint: string
  children: ReactNode
}) {
  return (
    <section className="grid gap-2" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-medium text-sm">
          {title}{' '}
          <span className="font-normal text-muted-foreground tabular-nums">
            {count}/{max}
          </span>
        </h3>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      {children}
    </section>
  )
}
