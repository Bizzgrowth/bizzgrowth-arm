import { Expand } from 'lucide-react'
import { useRef, useState } from 'react'
import { Lightbox, type LightboxVideo, useLightboxOrigins } from '@/components/ui/lightbox'
import { IMAGE_SIZES, type ImageVariant, responsiveImage } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { CoverImage } from './property-bits'

export { Lightbox } from '@/components/ui/lightbox'

/**
 * Galería: foto principal + miniaturas; abre un visor a pantalla completa que recorre también
 * los videos (reproductor propio).
 */
export function PropertyGallery({
  images,
  title,
  videos = [],
  thumbs,
  variants,
}: {
  images: string[]
  title: string
  videos?: LightboxVideo[]
  /** Miniaturas WebP livianas por URL de foto. */
  thumbs?: Record<string, string | null | undefined>
  /** Versiones por ancho por URL de foto (`srcset`). */
  variants?: Record<string, readonly ImageVariant[] | undefined>
}) {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const gridRef = useRef<HTMLDivElement>(null)
  const getOriginRect = useLightboxOrigins(gridRef)

  if (images.length === 0) {
    return <CoverImage src={null} alt={title} className="aspect-[16/9] rounded-2xl border" />
  }

  const openAt = (i: number) => {
    setIndex(i)
    setOpen(true)
  }
  const rest = images.slice(1, 5)
  /** Con versiones: `srcset`; sin ellas, la miniatura (secundarias) o la foto (principal). */
  const imageAt = (src: string, small: boolean) =>
    variants?.[src]?.length
      ? responsiveImage(src, variants[src])
      : { src: small ? (thumbs?.[src] ?? src) : src }

  return (
    <>
      <div
        ref={gridRef}
        className={cn(
          'grid gap-2 overflow-hidden rounded-2xl',
          rest.length > 0 && 'sm:grid-cols-[2fr_1fr] sm:grid-rows-2',
        )}
      >
        <button
          type="button"
          onClick={() => openAt(0)}
          data-lightbox-index={0}
          className="group relative row-span-2 overflow-hidden outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          // El nombre incluye el texto visible del botón ("N fotos", WCAG 2.5.3).
          aria-label={`Ver ${images.length} ${images.length === 1 ? 'foto' : 'fotos'} de ${title}`}
        >
          <CoverImage
            image={imageAt(images[0] as string, false)}
            sizes={IMAGE_SIZES.galleryMain}
            alt={title}
            priority
            className="aspect-[16/10] h-full sm:aspect-auto sm:min-h-80"
            imgClassName="group-hover:scale-[1.03] motion-reduce:group-hover:scale-100"
          />
          <span className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 font-medium text-white text-xs backdrop-blur-sm transition-transform duration-300 ease-(--ease-spring) group-hover:scale-105">
            <Expand className="size-3.5" aria-hidden="true" />
            {images.length} {images.length === 1 ? 'foto' : 'fotos'}
          </span>
        </button>
        {rest.length > 0 && (
          <div className="hidden grid-cols-2 gap-2 sm:row-span-2 sm:grid">
            {rest.map((src, i) => (
              <button
                key={src}
                type="button"
                onClick={() => openAt(i + 1)}
                data-lightbox-index={i + 1}
                className={cn(
                  'group relative overflow-hidden outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  rest.length === 1 && 'col-span-2 row-span-2',
                  rest.length === 2 && 'col-span-2',
                  rest.length === 3 && i === 0 && 'col-span-2',
                )}
                aria-label={
                  i === rest.length - 1 && images.length > 5
                    ? `Ver foto ${i + 2} de ${images.length} (+${images.length - 5} más)`
                    : `Ver foto ${i + 2} de ${images.length}`
                }
              >
                <CoverImage
                  image={imageAt(src, true)}
                  sizes={IMAGE_SIZES.galleryThumb}
                  alt=""
                  className="h-full min-h-24"
                  imgClassName="group-hover:scale-[1.05] motion-reduce:group-hover:scale-100"
                />
                {i === rest.length - 1 && images.length > 5 && (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/50 font-semibold text-lg text-white">
                    +{images.length - 5}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
      <Lightbox
        images={images}
        videos={videos}
        thumbs={thumbs}
        variants={variants}
        title={title}
        open={open}
        onOpenChange={setOpen}
        index={index}
        onIndexChange={setIndex}
        getOriginRect={getOriginRect}
      />
    </>
  )
}
