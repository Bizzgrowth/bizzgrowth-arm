import {
  CARD_GALLERY_MAX,
  CARD_PHOTO_MAX_WIDTH,
  type CardPhoto,
  type MediaVariant,
} from '@inmobiliaria/contracts'

/*
 * Fotos livianas del ciclo de las tarjetas de listado. Se arman con los metadatos de
 * multimedia que el listado YA consulta en una sola vuelta (sin consultas por propiedad): el
 * portal/catálogo los trae de `publicMediaByUrl` (solo filas `ready` y aprobadas, rol
 * `app_public`) y el panel de `mediaByUrl` (sin versiones públicas si no está aprobada).
 */

/** Lo mínimo de un registro de multimedia que hace falta para la tarjeta. */
export interface CardMediaInfo {
  thumbUrl: string | null
  variants: MediaVariant[]
}

/** Versiones ≤ 960 px (de menor a mayor); si ninguna cabe, solo la más chica. */
function smallVariants(variants: readonly MediaVariant[]): MediaVariant[] {
  const sorted = [...variants].sort((a, b) => a.width - b.width)
  const small = sorted.filter((v) => v.width <= CARD_PHOTO_MAX_WIDTH)
  if (small.length > 0) return small
  return sorted.slice(0, 1)
}

/** Foto liviana de una URL, o null si no hay versión liviana (nunca la foto completa). */
export function cardPhotoOf(info: CardMediaInfo | undefined): CardPhoto | null {
  if (!info) return null
  const variants = smallVariants(info.variants)
  const fallback = info.thumbUrl ?? variants.find((v) => v.width >= 480)?.url ?? variants[0]?.url
  if (!fallback) return null
  return { url: fallback, variants }
}

/**
 * Fotos 2.ª–6.ª de `images` (ya filtradas a lo publicable/visible por quien llama) con su
 * versión liviana. Las que no pasaron por el procesamiento o no están aprobadas se saltan.
 */
export function galleryThumbsOf(
  images: readonly string[],
  media: { get(url: string): CardMediaInfo | undefined },
): CardPhoto[] {
  return images.slice(1, CARD_GALLERY_MAX).flatMap((u) => {
    const photo = cardPhotoOf(media.get(u))
    return photo ? [photo] : []
  })
}
