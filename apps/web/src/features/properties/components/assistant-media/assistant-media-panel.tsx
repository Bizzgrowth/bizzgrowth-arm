import type { PropertyAssistantMediaLimit, PropertyMedia } from '@inmobiliaria/contracts'
import { Clapperboard, Eye, Info, MessageCircle, Wand2, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { SortableGrid, SortableTile } from '../media-manager/sortable-grid'
import { autoPick } from './selection'
import { WhatsappPreview } from './whatsapp-preview'

/**
 * «Fotos para WhatsApp»: las que el asistente puede enviar de esta propiedad, en el orden
 * en que salen. Contador «3 de 10», reordenar (arrastre, táctil y teclado), quitar, elegir las
 * primeras N de un toque, vista previa de cómo le llega al cliente y aviso suave si no hay
 * ninguna. Se marcan en la galería con «Enviar por WhatsApp» (formulario) o en la ficha.
 */
export function AssistantMediaPanel({
  title,
  images,
  meta,
  value,
  onChange,
  limit,
  disabled,
  readOnly,
  error,
}: {
  title: string
  images: string[]
  meta: Map<string, PropertyMedia>
  value: string[]
  onChange: (next: string[]) => void
  limit: PropertyAssistantMediaLimit
  disabled?: boolean
  readOnly?: boolean
  error?: string
}) {
  const [preview, setPreview] = useState(false)
  const { max, perReply } = limit
  const autoCount = Math.min(max, images.length)
  const pct = Math.min(100, Math.round((value.length / max) * 100))
  const isVideo = (url: string) => meta.get(url)?.kind === 'video' || /\.(mp4|mov|webm)$/i.test(url)

  return (
    <section
      aria-labelledby="assistant-media-title"
      className="grid gap-3 rounded-2xl border border-success/25 bg-success/5 p-4"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-success/15 text-success">
          <MessageCircle className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="assistant-media-title" className="font-semibold text-sm">
            Fotos para WhatsApp
          </h3>
          <p className="text-pretty text-muted-foreground text-xs">
            El Empleado IA solo las envía cuando un cliente se interesa en esta propiedad o pide
            fotos
            {perReply > 0 ? `, de a ${perReply} y en este orden` : ''}.
          </p>
        </div>
        <div className="grid shrink-0 justify-items-end gap-1 pt-0.5">
          <span className="font-semibold text-sm tabular-nums" aria-live="polite">
            {value.length} de {max}
          </span>
          {/* Barra decorativa: el número de arriba ya lo anuncia. */}
          <span
            className="h-1.5 w-16 overflow-hidden rounded-full bg-success/15 sm:w-24"
            aria-hidden="true"
          >
            <span
              className="block h-full origin-left rounded-full bg-success transition-transform duration-300 motion-reduce:transition-none"
              style={{ transform: `scaleX(${pct / 100})` }}
            />
          </span>
        </div>
      </div>

      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || autoCount === 0}
            onClick={() => onChange(autoPick(images, max))}
          >
            <Wand2 />
            Elegir automáticamente las primeras {autoCount || max}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setPreview(true)}>
            <Eye />
            Vista previa
          </Button>
          {value.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => onChange([])}
            >
              Quitar todas
            </Button>
          )}
        </div>
      )}

      {value.length === 0 ? (
        <p className="flex items-start gap-2 rounded-xl bg-background/70 p-3 text-muted-foreground text-xs">
          <Info className="mt-px size-4 shrink-0 text-success" aria-hidden="true" />
          <span>
            El Empleado IA solo enviará la portada y el enlace a la ficha.
            {!readOnly && ' Marca «WhatsApp» en las fotos que quieras que envíe.'}
          </span>
        </p>
      ) : (
        <SortableGrid
          ids={value}
          onReorder={onChange}
          disabled={disabled || readOnly}
          label="Orden de envío por WhatsApp"
          className="grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6"
        >
          {value.map((url, i) => (
            <SortableTile
              key={url}
              id={url}
              disabled={disabled || readOnly}
              label={`${isVideo(url) ? 'Video' : 'Foto'} ${i + 1} de WhatsApp`}
            >
              {(handle) => (
                <ChosenTile
                  url={url}
                  media={meta.get(url)}
                  position={i + 1}
                  video={isVideo(url)}
                  handle={readOnly ? null : handle(`envío ${i + 1}`)}
                  onRemove={readOnly ? undefined : () => onChange(value.filter((u) => u !== url))}
                  disabled={disabled}
                />
              )}
            </SortableTile>
          ))}
        </SortableGrid>
      )}
      {error && (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      )}

      <WhatsappPreview
        open={preview}
        onOpenChange={setPreview}
        title={title || 'Tu propiedad'}
        items={(value.length ? value : images.slice(0, 1)).map((url) => ({
          url,
          media: meta.get(url),
          video: isVideo(url),
        }))}
        selected={value.length > 0}
        perReply={perReply}
      />
    </section>
  )
}

function ChosenTile({
  url,
  media,
  position,
  video,
  handle,
  onRemove,
  disabled,
}: {
  url: string
  media?: PropertyMedia
  position: number
  video: boolean
  handle: ReactNode
  onRemove?: () => void
  disabled?: boolean
}) {
  const thumb = media?.thumbUrl ?? media?.posterUrl ?? (video ? null : url)
  return (
    <>
      {thumb ? (
        <img
          src={thumb}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <span className="grid size-full place-items-center text-muted-foreground">
          <Clapperboard className="size-6" aria-hidden="true" />
        </span>
      )}
      <span className="absolute top-1.5 left-1.5 grid size-6 place-items-center rounded-full bg-success font-bold text-[0.7rem] text-success-foreground tabular-nums shadow-sm">
        {position}
      </span>
      {video && (
        <Clapperboard
          className="absolute top-2 right-2 size-4 text-white drop-shadow"
          aria-label="Video"
        />
      )}
      {(handle || onRemove) && (
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/60 to-transparent p-1">
          {handle}
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              disabled={disabled}
              aria-label={`Quitar de WhatsApp el envío ${position}`}
              className="flex size-8 items-center justify-center rounded-md bg-black/45 text-white hover:bg-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <X className="size-4" />
            </button>
          )}
        </span>
      )}
    </>
  )
}
