import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { properties } from '../../../db/schema'
import { usableMediaUrls } from '../../property-media/whatsapp'
import { assistantMediaKey, assistantSendable, type BotMediaItem } from '../assistant-media'
import type { MediaCaps } from './delivery'
import type { PropertyMedia } from './shared'

/*
 * Qué fotos/videos salen en ESTE turno (la API decide; la IA solo dice de qué propiedad).
 *
 *  1. Nunca en un listado: si el turno presenta una lista nueva o la IA pide archivos de 2+
 *     propiedades, no sale ninguno (falla de producción: 3 tarjetas + 30 fotos).
 *  2. De la ÚNICA propiedad pedida se toma la selección de la base (o la portada, sin selección),
 *     NO las URLs que trajo la IA: una foto no elegida nunca sale.
 *  3. Se salta lo ya enviado en la conversación (`media_sent`, por archivo) y se manda el
 *     siguiente tramo en orden, con el tope por respuesta = mín(fotos por propiedad, archivos por
 *     respuesta) del nodo Búsqueda. Lo que queda sale con «¿te mando más?» en otro turno.
 *  4. Si la IA pidió SOLO video, se toman solo los videos elegidos (en su orden).
 */

export interface MediaBatchItem extends BotMediaItem {
  key: string
}

export interface MediaBatch {
  propertyId: string
  title: string
  items: MediaBatchItem[]
  /** Archivos enviables de la propiedad en este modo (selección completa o solo videos). */
  total: number
  /** Posición (desde 1) del primero del tramo dentro de la selección. */
  from: number
  /** Los que siguen sin enviar después de este tramo. */
  remaining: number
  /** false = sin selección: solo la portada y el enlace a la ficha. */
  selected: boolean
}

export type MediaPlan =
  | { batch: MediaBatch }
  | { batch: null; skipped: 'none' | 'listing' | 'cap' | 'all_sent'; propertyIds: string[] }

/** Parte pura: el siguiente tramo sin repetir lo enviado, dentro del tope. */
export function pickMediaBatch(
  list: BotMediaItem[],
  propertyId: string,
  sent: Record<string, unknown>,
  caps: MediaCaps,
): { items: MediaBatchItem[]; from: number; remaining: number } {
  const size = Math.max(0, Math.min(caps.perProperty, caps.perTurn))
  const keyed = list.map((m) => ({ ...m, key: assistantMediaKey(propertyId, m) }))
  const pending = keyed.filter((m) => !sent[m.key])
  const items = size > 0 ? pending.slice(0, size) : []
  const first = items[0]
  return {
    items,
    from: first ? keyed.findIndex((m) => m.key === first.key) + 1 : 0,
    remaining: pending.length - items.length,
  }
}

export async function planAssistantMedia(
  tx: Tx,
  a: {
    tenantId: string
    requests: PropertyMedia[]
    available: Set<string>
    sent: Record<string, unknown>
    caps: MediaCaps
    listing: boolean
  },
): Promise<MediaPlan> {
  const ids = [...new Set(a.requests.map((m) => m.property_id))].filter((id) => a.available.has(id))
  if (ids.length === 0) return { batch: null, skipped: 'none', propertyIds: [] }
  if (a.listing || ids.length > 1) return { batch: null, skipped: 'listing', propertyIds: ids }
  const [propertyId] = ids as [string]
  const [p] = await tx
    .select({
      title: properties.title,
      images: properties.images,
      videos: properties.videos,
      assistantMedia: properties.assistantMedia,
    })
    .from(properties)
    .where(and(eq(properties.id, propertyId), eq(properties.tenantId, a.tenantId)))
  if (!p) return { batch: null, skipped: 'none', propertyIds: ids }
  const usable = await usableMediaUrls(tx, a.tenantId, [...p.images, ...p.videos])
  const { items, selected } = assistantSendable(p, usable)
  const onlyVideo = a.requests
    .filter((m) => m.property_id === propertyId)
    .every((m) => m.type === 'video')
  const list = onlyVideo ? items.filter((m) => m.type === 'video') : items
  if (list.length === 0) return { batch: null, skipped: 'none', propertyIds: ids }
  const picked = pickMediaBatch(list, propertyId, a.sent, a.caps)
  if (picked.items.length === 0) {
    const skipped = Math.min(a.caps.perProperty, a.caps.perTurn) <= 0 ? 'cap' : 'all_sent'
    return { batch: null, skipped, propertyIds: ids }
  }
  return {
    batch: { propertyId, title: p.title, total: list.length, selected, ...picked },
  }
}

/** Lo que el cliente escribe para pedir el siguiente tramo (el prompt de la IA usa lo mismo). */
export const MORE_MEDIA_HINT = '¿Te mando más? Escríbeme «más fotos» 😊'

/**
 * Pie de foto del álbum (solo en el PRIMER archivo: WhatsApp agrupa la ráfaga y no repite texto).
 * Con selección: «📷 Título · 1–5 de 10» y, si quedan, la oferta de más; sin selección (solo la
 * portada): el enlace a la ficha. Es determinista: no depende de que la IA lo recuerde.
 */
export function albumCaption(batch: MediaBatch, fichaUrl: string): string {
  if (!batch.selected) return `📷 ${batch.title}\nMás fotos en la ficha: ${fichaUrl}`
  const to = batch.from + batch.items.length - 1
  const whole = batch.total <= 1 || (batch.from === 1 && to === batch.total)
  const range = batch.from === to ? `${to}` : `${batch.from}–${to}`
  const head = whole ? `📷 ${batch.title}` : `📷 ${batch.title} · ${range} de ${batch.total}`
  return batch.remaining > 0 ? `${head}\n${MORE_MEDIA_HINT}` : head
}
