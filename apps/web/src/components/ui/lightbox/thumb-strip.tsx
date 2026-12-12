import { Play } from 'lucide-react'
import { type RefObject, useMemo } from 'react'
import { type ImageVariant, smallestVariant } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { stripSource } from './sources'
import { StripBar } from './strip-bar'
import type { LightboxVideo } from './types'
import { edgeMask, useStripEdges } from './use-strip-edges'
import { useStripQueue } from './use-strip-queue'
import { useWheelScroll } from './use-wheel-scroll'

/** Tira sin barra nativa (se esconde sola en Mac y celulares): la propia va debajo (`StripBar`). */
const STRIP =
  'flex touch-pan-x gap-2 overflow-x-auto overscroll-x-contain px-3 pt-3 pb-2 transition-opacity duration-200 [scrollbar-width:none] group-data-closing/lightbox:opacity-0 sm:justify-center-safe sm:px-4 [&::-webkit-scrollbar]:hidden'

const TILE =
  'relative size-14 shrink-0 overflow-hidden rounded-lg bg-white/10 opacity-45 outline-none ring-white transition-[opacity,scale,box-shadow] duration-200 ease-(--ease-out-expo) hover:opacity-85 focus-visible:ring-2 sm:size-16'

/**
 * Tira de miniaturas del visor: fotos y después videos (pestañas). Cada miniatura es la versión
 * más liviana de la foto (la misma que usa el visor de vista previa) y se pide por turnos con
 * prioridad baja, solo después de que llegue la foto actual (`ready`; ver `useStripQueue`).
 */
export function ThumbStrip({
  stripRef,
  images,
  videos,
  thumbs,
  variants,
  index,
  ready,
  onSelect,
}: {
  stripRef: RefObject<HTMLDivElement | null>
  images: string[]
  videos: LightboxVideo[]
  thumbs?: Record<string, string | null | undefined>
  variants?: Record<string, readonly ImageVariant[] | undefined>
  index: number
  /** La foto actual ya llegó: la tira puede empezar a pedir sus miniaturas. */
  ready: boolean
  onSelect: (i: number) => void
}) {
  const urls = useMemo(
    () => [
      ...images.map((src) => stripSource(src, variants?.[src], thumbs?.[src])),
      ...videos.map((v) => smallestVariant(v.posterVariants)?.url ?? v.poster ?? null),
    ],
    [images, videos, variants, thumbs],
  )
  const loadable = useMemo(() => urls.map(Boolean), [urls])
  const { requested, settle } = useStripQueue(loadable, index, ready)
  useWheelScroll(stripRef)
  const view = useStripEdges(stripRef, [urls.length])

  const thumb = (i: number) => {
    const url = urls[i]
    if (!url || !requested.has(i)) return null
    return (
      <img
        src={url}
        alt=""
        decoding="async"
        fetchPriority="low"
        onLoad={() => settle(i)}
        onError={() => settle(i)}
        className="size-full animate-fade-in object-cover"
      />
    )
  }

  return (
    <>
      <div
        ref={stripRef}
        className={STRIP}
        style={edgeMask(view)}
        role="tablist"
        aria-label="Miniaturas"
      >
        {images.map((src, i) => (
          <button
            key={src}
            type="button"
            role="tab"
            data-strip-index={i}
            aria-selected={i === index}
            aria-label={`Foto ${i + 1}`}
            onClick={() => onSelect(i)}
            className={cn(TILE, i === index && 'scale-[1.04] opacity-100 ring-2')}
          >
            {thumb(i)}
          </button>
        ))}
        {videos.map((v, k) => {
          const i = images.length + k
          return (
            <button
              key={v.src}
              type="button"
              role="tab"
              data-strip-index={i}
              aria-selected={i === index}
              aria-label={`Video ${k + 1}`}
              onClick={() => onSelect(i)}
              className={cn(TILE, i === index && 'scale-[1.04] opacity-100 ring-2')}
            >
              {thumb(i)}
              <span className="absolute inset-0 grid place-items-center bg-black/25">
                <Play className="size-4 fill-current" aria-hidden="true" />
              </span>
            </button>
          )
        })}
      </div>
      <StripBar stripRef={stripRef} view={view} />
    </>
  )
}
