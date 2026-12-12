import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { properties, propertyMedia } from '../../db/schema'

/** SQL de `property_media` (sin reglas ni HTTP). Siempre dentro de una transacción con RLS. */

export type MediaRow = typeof propertyMedia.$inferSelect
export type MediaInsert = typeof propertyMedia.$inferInsert

export async function insert(tx: Tx, values: MediaInsert): Promise<MediaRow> {
  const [row] = await tx.insert(propertyMedia).values(values).returning()
  if (!row) throw new Error('No se pudo registrar el archivo')
  return row
}

export async function findById(tx: Tx, id: string): Promise<MediaRow | undefined> {
  const [row] = await tx.select().from(propertyMedia).where(eq(propertyMedia.id, id))
  return row
}

export async function findByIds(tx: Tx, ids: string[]): Promise<MediaRow[]> {
  if (ids.length === 0) return []
  return tx.select().from(propertyMedia).where(inArray(propertyMedia.id, ids))
}

export async function findByUploadId(tx: Tx, uploadId: string): Promise<MediaRow | undefined> {
  const [row] = await tx.select().from(propertyMedia).where(eq(propertyMedia.uploadId, uploadId))
  return row
}

/** Metadatos de las URLs dadas (las que no pasaron por el procesamiento no aparecen). */
export async function findByUrls(tx: Tx, tenantId: string, urls: string[]): Promise<MediaRow[]> {
  const unique = [...new Set(urls)]
  if (unique.length === 0) return []
  return tx
    .select()
    .from(propertyMedia)
    .where(and(eq(propertyMedia.tenantId, tenantId), inArray(propertyMedia.url, unique)))
}

/** `failed` → `processing` (reintento manual); solo si aún existe el original. */
export async function markRetry(tx: Tx, id: string): Promise<MediaRow | undefined> {
  const [row] = await tx
    .update(propertyMedia)
    .set({ status: 'processing', progress: 0, error: null })
    .where(
      and(
        eq(propertyMedia.id, id),
        eq(propertyMedia.status, 'failed'),
        sql`${propertyMedia.sourceKey} is not null`,
      ),
    )
    .returning()
  return row
}

export async function remove(tx: Tx, id: string): Promise<MediaRow | undefined> {
  const [row] = await tx.delete(propertyMedia).where(eq(propertyMedia.id, id)).returning()
  return row
}

/** ¿Alguna propiedad del tenant usa esta URL en sus fotos o videos? */
export async function isReferenced(tx: Tx, tenantId: string, url: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: properties.id })
    .from(properties)
    .where(
      and(
        eq(properties.tenantId, tenantId),
        sql`(${url} = any(${properties.images}) or ${url} = any(${properties.videos}))`,
      ),
    )
    .limit(1)
  return !!row
}

/**
 * Huérfanos: archivos que ninguna propiedad del tenant usa y que tienen más de `olderThan`
 * (subidos y nunca guardados en una propiedad, o quitados del formulario). Para el job de
 * mantenimiento (pool de sistema).
 */
export async function findOrphans(tx: Tx, olderThan: Date, limit: number): Promise<MediaRow[]> {
  return tx
    .select()
    .from(propertyMedia)
    .where(
      and(
        lt(propertyMedia.updatedAt, olderThan),
        sql`not exists (
          select 1 from ${properties} p
          where p.tenant_id = ${propertyMedia.tenantId}
            and (${propertyMedia.url} = any(p.images) or ${propertyMedia.url} = any(p.videos))
        )`,
        // la foto que reemplazó una imagen con IA del copiloto se CONSERVA (recuperable).
        sql`not exists (
          select 1 from public.copilot_image_events e
          where e.tenant_id = ${propertyMedia.tenantId} and e.replaced_url = ${propertyMedia.url}
        )`,
      ),
    )
    .limit(limit)
}

/** Borra filas por id (tras borrar sus archivos). */
export async function removeMany(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.delete(propertyMedia).where(inArray(propertyMedia.id, ids))
}
