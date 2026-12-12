import { srcSetOf } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import type { VideoPlayerProps } from './types'

/**
 * Póster liviano: los reproductores del detalle van en 2 columnas (~360 px) en escritorio. En
 * móvil, como en las tarjetas, `50vw` a propósito: un cuadro fijo con el botón de reproducir
 * encima se ve bien a 1,3–1,8× y pesa un tercio que el de 1280 px.
 */
export const DEFAULT_POSTER_SIZES = '(min-width: 1024px) 400px, 50vw'

/**
 * Póster del video como `<img>` adaptable (el atributo `poster` de `<video>` no admite
 * `srcset`): el marcador de carga y el reproductor usan el mismo `srcset`/`sizes`, así que el
 * navegador baja UNA versión, la del tamaño en pantalla.
 */
export function VideoPoster({
  poster,
  posterVariants,
  posterSizes,
  className,
}: Pick<VideoPlayerProps, 'poster' | 'posterVariants' | 'posterSizes'> & { className?: string }) {
  const srcSet = srcSetOf(posterVariants)
  const src = poster ?? posterVariants?.at(-1)?.url
  if (!src) return null
  return (
    <img
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? (posterSizes ?? DEFAULT_POSTER_SIZES) : undefined}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn('pointer-events-none absolute inset-0 size-full object-contain', className)}
    />
  )
}
