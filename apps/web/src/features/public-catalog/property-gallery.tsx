import { Expand, ImageOff } from 'lucide-react'
import { m } from 'motion/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Lightbox, type LightboxVideo, useLightboxOrigins } from '@/components/ui/lightbox'
import { IMAGE_SIZES, type ImageVariant, srcSetOf } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { slideUp, staggerContainer } from '@/motion/presets'
import { AiEditedBadge, aiEditedNotices } from './ai-edited-badge'

/**
 * Galería: imagen principal + miniaturas (desktop) y visor a pantalla completa con teclado que
 * recorre también los videos. Las fotos secundarias se piden cuando ya llegó la principal (LCP) y
 * con prioridad baja: en una red lenta no le quitan ancho de banda.
 */
export function PropertyGallery({
  images,
  title,
  videos = [],
  thumbs: thumbUrls,
  variants,
  aiEdited,
}: {
  images: string[]
  title: string
  videos?: LightboxVideo[]
  thumbs?: Record<string, string | null | undefined>
  /** Versiones por ancho por URL de foto (`srcset`). */
  variants?: Record<string, readonly ImageVariant[] | undefined>
  /** Fotos editadas con IA (solo llegan si la inmobiliaria activó el aviso). */
  aiEdited?: ReadonlySet<string>
}) {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const count = images.length
  const gridRef = useRef<HTMLDivElement>(null)
  const getOriginRect = useLightboxOrigins(gridRef)
  const mainRef = useRef<HTMLImageElement>(null)
  const [mainDone, setMainDone] = useState(false)
  // La principal suele venir ya descargada (documento de la API): entonces no se espera.
  useLayoutEffect(() => {
    const img = mainRef.current
    if (img?.complete && img.naturalWidth > 0) setMainDone(true)
  }, [])

  const openAt = (i: number) => {
    setIndex(i)
    setOpen(true)
  }

  if (count === 0) {
    return (
      <div className="flex aspect-[16/7] items-center justify-center rounded-2xl border bg-muted text-muted-foreground">
        <ImageOff className="size-8" aria-hidden="true" />
        <span className="sr-only">Sin fotos</span>
      </div>
    )
  }

  const thumbs = images.slice(1, 5)
  const mainEdited = aiEdited?.has(images[0] as string) ?? false

  return (
    <>
      <m.div
        ref={gridRef}
        variants={staggerContainer(0.06)}
        initial="hidden"
        animate="visible"
        className={cn('grid gap-3', thumbs.length > 0 && 'sm:grid-cols-4 sm:grid-rows-2')}
      >
        {/* Foto principal = LCP: visible desde el primer pintado (sin animación de entrada). */}
        <button
          type="button"
          onClick={() => openAt(0)}
          data-lightbox-index={0}
          className="group relative overflow-hidden rounded-2xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 sm:col-span-2 sm:row-span-2"
          aria-label={`Ver las ${count} fotos de la galería${mainEdited ? ' (la primera, editada con IA)' : ''}`}
        >
          <img
            ref={mainRef}
            src={images[0]}
            srcSet={srcSetOf(variants?.[images[0] as string])}
            sizes={IMAGE_SIZES.publicMain}
            alt={title}
            fetchPriority="high"
            // Ya descargada y pintada por el documento de la API: decodificación síncrona
            // para que el cambio del esqueleto a React no deje un cuadro vacío.
            decoding="sync"
            onLoad={() => setMainDone(true)}
            onError={() => setMainDone(true)}
            className="aspect-[4/3] size-full object-cover transition-transform duration-700 ease-(--ease-out-expo) group-hover:scale-[1.03]"
          />
          <span className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 font-medium text-white text-xs backdrop-blur-md">
            <Expand className="size-3.5" aria-hidden="true" />
            {count} fotos
          </span>
          {mainEdited && <AiEditedBadge />}
        </button>
        {thumbs.map((src, i) => (
          <m.button
            key={src}
            type="button"
            variants={slideUp}
            onClick={() => openAt(i + 1)}
            data-lightbox-index={i + 1}
            className="group relative hidden overflow-hidden rounded-2xl bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 sm:block"
            aria-label={`Ver foto ${i + 2} de ${count}${aiEdited?.has(src) ? ' (editada con IA)' : ''}`}
          >
            <img
              src={
                mainDone ? (variants?.[src]?.length ? src : (thumbUrls?.[src] ?? src)) : undefined
              }
              srcSet={mainDone ? srcSetOf(variants?.[src]) : undefined}
              sizes={IMAGE_SIZES.publicThumb}
              alt=""
              loading="lazy"
              // No compiten con la foto principal (LCP) en redes lentas.
              fetchPriority="low"
              decoding="async"
              className="aspect-[4/3] size-full object-cover transition-transform duration-700 ease-(--ease-out-expo) group-hover:scale-[1.05]"
            />
            {aiEdited?.has(src) && <AiEditedBadge compact className="top-2 left-2" />}
          </m.button>
        ))}
      </m.div>

      <Lightbox
        images={images}
        videos={videos}
        thumbs={thumbUrls}
        variants={variants}
        title={title}
        notices={aiEdited?.size ? aiEditedNotices(aiEdited) : undefined}
        open={open}
        onOpenChange={setOpen}
        index={index}
        onIndexChange={setIndex}
        getOriginRect={getOriginRect}
      />
    </>
  )
}
