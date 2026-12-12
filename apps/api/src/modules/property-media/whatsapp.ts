import { and, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { propertyMedia } from '../../db/schema'
import type { StorageService } from '../../integrations/storage'
import type { MediaRow } from './repo'

/*
 * Multimedia para el bot de WhatsApp.
 *  - Búsqueda: solo se ofrecen fotos/videos utilizables (procesados `ready` y APROBADOS por la
 *    moderación, o URLs heredadas).
 *  - Envío: WhatsApp no acepta videos > 16 MB → se manda la versión ligera (`whatsapp.mp4`); si
 *    no se pudo generar (video muy largo), se manda el ENLACE al video en un texto.
 */

type Storage = Pick<StorageService, 'keyFromUrl' | 'urlFor'>

async function rowsByUrl(tx: Tx, tenantId: string, urls: string[]): Promise<Map<string, MediaRow>> {
  const unique = [...new Set(urls)]
  if (unique.length === 0) return new Map()
  const rows = await tx
    .select()
    .from(propertyMedia)
    .where(and(eq(propertyMedia.tenantId, tenantId), inArray(propertyMedia.url, unique)))
  return new Map(rows.map((r) => [r.url, r]))
}

/**
 * URLs utilizables: sin registro (heredadas/externas) o procesadas y aprobadas. Una foto en
 * revisión o rechazada nunca la envía el asistente.
 */
export async function usableMediaUrls(
  tx: Tx,
  tenantId: string,
  urls: string[],
): Promise<Set<string>> {
  const rows = await rowsByUrl(tx, tenantId, urls)
  return new Set(
    urls.filter((u) => {
      const row = rows.get(u)
      return !row || (row.status === 'ready' && row.moderationStatus === 'approved')
    }),
  )
}

export interface WhatsappVideoPlan {
  /** URL (de storage, relativa o absoluta) que se envía como video. */
  send: string[]
  /** URLs absolutas que se comparten como enlace (video demasiado pesado para WhatsApp). */
  links: string[]
}

/**
 * Para cada URL de video (como la devolvió el bot, posiblemente absoluta): la versión ligera si
 * existe, el enlace si el video está listo pero no cabe en WhatsApp, o nada si aún se procesa
 * o falló. URLs sin registro (heredadas) se envían tal cual.
 */
export async function planWhatsappVideos(
  tx: Tx,
  storage: Storage,
  tenantId: string,
  urls: string[],
  absoluteUrl: (url: string) => string,
): Promise<WhatsappVideoPlan> {
  const plan: WhatsappVideoPlan = { send: [], links: [] }
  if (urls.length === 0) return plan
  // El bot recibe URLs absolutas: se normalizan a la URL guardada a partir de la clave.
  const stored = urls.map((u) => {
    const key = storage.keyFromUrl(u)
    return key ? storage.urlFor(key) : u
  })
  const rows = await rowsByUrl(tx, tenantId, stored)
  stored.forEach((url, i) => {
    const original = urls[i] ?? url
    const row = rows.get(url)
    if (!row) {
      plan.send.push(original)
      return
    }
    if (row.status !== 'ready' || row.moderationStatus !== 'approved') return
    if (row.whatsappKey) plan.send.push(storage.urlFor(row.whatsappKey))
    else plan.links.push(absoluteUrl(row.url))
  })
  return plan
}
