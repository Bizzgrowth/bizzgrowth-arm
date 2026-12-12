import type { MediaVariant, PropertyMedia, PublicMedia } from '@inmobiliaria/contracts'
import { type ResponsiveImage, responsiveImage } from '@/lib/responsive-image'

/*
 * Ayudas de multimedia de una propiedad (internas y catálogo público): metadatos por URL,
 * imágenes por tamaño (`srcset`) y videos reproducibles (HLS + MP4).
 */

type AnyMedia = Pick<PropertyMedia, 'url' | 'thumbUrl' | 'posterUrl' | 'width' | 'height'> &
  Partial<
    Pick<
      PropertyMedia,
      'status' | 'kind' | 'durationMs' | 'progress' | 'error' | 'variants' | 'hlsUrl'
    >
  >

export function mediaByUrl<M extends AnyMedia>(media: readonly M[] | undefined): Map<string, M> {
  return new Map((media ?? []).map((m) => [m.url, m]))
}

/** Miniatura WebP de una foto si existe (tarjetas y tiras), si no la propia foto. */
export function thumbOf(url: string, byUrl: Map<string, AnyMedia>): string {
  return byUrl.get(url)?.thumbUrl ?? url
}

/** Foto adaptable: `srcset` con sus versiones por ancho (o la miniatura/URL si no hay). */
export function imageOf(url: string, byUrl: Map<string, AnyMedia>): ResponsiveImage {
  const m = byUrl.get(url)
  if (m?.variants && m.variants.length > 0) return responsiveImage(url, m.variants)
  return { src: url, width: m?.width ?? undefined, height: m?.height ?? undefined }
}

/** Portada adaptable de una propiedad (`srcset` si hay versiones) o null sin fotos. */
export function coverImageOf(p: {
  images: string[]
  media?: readonly AnyMedia[]
}): ResponsiveImage | null {
  const first = p.images[0]
  if (!first) return null
  const m = p.media?.find((x) => x.url === first)
  if (m?.variants && m.variants.length > 0) return responsiveImage(first, m.variants)
  // Sin versiones: la miniatura de 640 px si existe (nunca la foto completa si se puede evitar).
  return { src: m?.thumbUrl ?? first }
}

/** Portada liviana de una propiedad (miniatura WebP si existe) o null sin fotos. */
export function coverOf(p: { images: string[]; media?: readonly AnyMedia[] }): string | null {
  const first = p.images[0]
  if (!first) return null
  return p.media?.find((m) => m.url === first)?.thumbUrl ?? first
}

/** Mapa URL → miniatura para el visor. */
export function thumbsFor(urls: string[], byUrl: Map<string, AnyMedia>) {
  return Object.fromEntries(urls.map((u) => [u, byUrl.get(u)?.thumbUrl ?? null]))
}

/** Mapa URL → versiones por ancho (galería y visor). */
export function variantsFor(
  urls: string[],
  byUrl: Map<string, AnyMedia>,
): Record<string, MediaVariant[] | undefined> {
  return Object.fromEntries(urls.map((u) => [u, byUrl.get(u)?.variants]))
}

export interface PlayableVideo {
  src: string
  /** Playlist HLS (video adaptativo); null = solo MP4. */
  hls: string | null
  poster: string | null
  /** Versiones por ancho del póster (el reproductor elige la liviana en pantallas chicas). */
  posterVariants: MediaVariant[]
  aspect: number | null
  durationMs: number | null
}

/** Videos listos para reproducir (los que aún se procesan o fallaron no se ofrecen). */
export function playableVideos(
  videos: string[],
  media: readonly (AnyMedia | PublicMedia)[] | undefined,
): PlayableVideo[] {
  const byUrl = mediaByUrl(media as AnyMedia[] | undefined)
  return videos.flatMap((src) => {
    const m = byUrl.get(src)
    if (m?.status && m.status !== 'ready') return []
    return [
      {
        src,
        hls: m?.hlsUrl ?? null,
        poster: m?.posterUrl ?? null,
        posterVariants: m?.variants ?? [],
        aspect: m?.width && m.height ? m.width / m.height : null,
        durationMs: m?.durationMs ?? null,
      },
    ]
  })
}
