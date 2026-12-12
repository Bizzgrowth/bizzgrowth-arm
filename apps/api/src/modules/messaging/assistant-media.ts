import { createHash } from 'node:crypto'

/*
 * Qué fotos y videos de UNA propiedad puede enviar el asistente por WhatsApp.
 *
 * Quien publica elige y ordena la selección (`properties.assistant_media`, casilla «Enviar por
 * WhatsApp» del formulario y la ficha). La API IMPONE esa selección en los dos lados:
 *  - la pasarela (`search-properties`, `get-property`) solo le muestra a la IA lo elegido;
 *  - el envío (`pipeline/media-batch.ts`) vuelve a leer la selección de la base y NO usa las URLs
 *    que devuelva la IA: aunque pida otra foto, solo sale lo elegido, en su orden.
 * Sin selección: solo la portada (la primera foto utilizable) y el enlace a la ficha en el pie.
 * Utilizable = procesada y aprobada (o heredada), igual que antes (`usableMediaUrls`).
 */

export type BotMediaType = 'image' | 'video'
export interface BotMediaItem {
  url: string
  type: BotMediaType
}

export interface PropertyMediaColumns {
  images: string[]
  videos: string[]
  assistantMedia: string[]
}

/** Lo enviable de una propiedad: la selección utilizable (en orden) o, sin ella, la portada. */
export function assistantSendable(
  p: PropertyMediaColumns,
  usable: Set<string>,
): { items: BotMediaItem[]; selected: boolean } {
  const videos = new Set(p.videos)
  const own = new Set([...p.images, ...p.videos])
  const items = [...new Set(p.assistantMedia)]
    .filter((u) => own.has(u) && usable.has(u))
    .map((url): BotMediaItem => ({ url, type: videos.has(url) ? 'video' : 'image' }))
  if (items.length) return { items, selected: true }
  const cover = p.images.find((u) => usable.has(u))
  return { items: cover ? [{ url: cover, type: 'image' }] : [], selected: false }
}

/**
 * Clave de lo ya enviado en `conversation_context.media_sent` (por archivo, para «¿te mando
 * más?» sin repetir): `<propiedad>:i:<huella>` (foto) o `<propiedad>:v:<huella>` (video). La
 * huella es de la URL GUARDADA (relativa), no de la absoluta que ve la IA. Las claves viejas
 * (`<propiedad>` = álbum, `<propiedad>:video`) ya no frenan nada: la selección es nueva.
 */
export function assistantMediaKey(propertyId: string, item: BotMediaItem): string {
  const hash = createHash('sha256').update(item.url).digest('hex').slice(0, 12)
  return `${propertyId}:${item.type === 'video' ? 'v' : 'i'}:${hash}`
}
