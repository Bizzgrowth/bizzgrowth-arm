import type {
  ModerationAlertStatus,
  ModerationMediaItem,
  ModerationPropertySummary,
  ModerationTenantRef,
  PropertyStatus,
  PropertyType,
} from '@inmobiliaria/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { properties, propertyMedia, tenants } from '../../../db/schema'
import type { DataAccess } from '../../../db/tenant'
import { type JobQueue, MEDIA_JOB_NAMES } from '../../../integrations/runtime'
import type { StorageService } from '../../../integrations/storage'
import type { Logger } from '../../../lib/logger'
import { publishEvent } from '../../../realtime/hub'
import { platformPreviewPath, propertyModerationOf } from '../service'

// Piezas comunes de la consola de moderación: dependencias, mapeos y "volver a mostrar" multimedia.

export interface QueueDeps {
  data: DataAccess
  storage: StorageService
  logger: Logger
  integrations: { queue: JobQueue }
}

export interface DecisionActor {
  userId: string
  /** Auditoría de plataforma dentro de la misma transacción. */
  audit(
    tx: Tx,
    entry: {
      tenantId: string
      action: string
      entity: string
      entityId: string
      diff?: Record<string, unknown>
    },
  ): Promise<void>
}

export const iso = (d: Date) => d.toISOString()
export const num = (v: string | null) => (v === null ? null : Number(v))
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

export const tenantRefColumns = { tId: tenants.id, tName: tenants.name, tSlug: tenants.slug }

export function tenantRef(r: { tId: string; tName: string; tSlug: string }): ModerationTenantRef {
  return { id: r.tId, name: r.tName, slug: r.tSlug }
}

export const alertStatusOf = (v: string | null): ModerationAlertStatus | null =>
  v === 'open' || v === 'reviewed' ? v : null

/**
 * Propiedades con alertas SIN REVISAR que importan: publicadas (`active`) u ocultas a mano y
 * editadas después (las que no se publican por una foto para adultos, salen por la alerta
 * de esa foto en la pestaña de multimedia y en la vista «Ocultas»). Una inactiva con alertas aparece cuando la activen. Usa el índice parcial
 * `idx_properties_alert_open`.
 */
export const propertyAlertOpen = sql`${properties.alertStatus} = 'open' and (${properties.status} = 'active' or ${properties.moderationStatus} = 'hidden')`

/** Fotos/videos con alerta sin revisar (índice parcial `idx_property_media_alert_open`). */
export const mediaAlertOpen = eq(propertyMedia.alertStatus, 'open')

/** Fotos/videos de la propiedad con alerta sin revisar (por URL dentro del tenant). */
export const mediaAlertsSql = sql<number>`(
  select count(*)::int from ${propertyMedia} m
  where m.tenant_id = ${properties.tenantId}
    and m.alert_status = 'open'
    and (m.url = any(${properties.images}) or m.url = any(${properties.videos}))
)`

export type MediaRow = typeof propertyMedia.$inferSelect
export type PropertyRow = typeof properties.$inferSelect

const quarantined = (r: Pick<MediaRow, 'thumbKey' | 'tenantId'>) =>
  !!r.thumbKey?.startsWith(`${r.tenantId}/quarantine/`)

/** Imagen para la plataforma: vista previa privada si está oculta; la miniatura pública si no. */
export function platformMediaPreview(
  r: MediaRow,
  storage: Pick<StorageService, 'urlFor'>,
): string | null {
  if (r.moderationStatus === 'rejected') return quarantined(r) ? platformPreviewPath(r.id) : null
  if (r.moderationStatus !== 'approved' || r.status !== 'ready') return null
  if (r.thumbKey && !quarantined(r)) return storage.urlFor(r.thumbKey)
  return r.kind === 'image' ? r.url : null
}

export function mediaItemCore(
  r: MediaRow,
  storage: Pick<StorageService, 'urlFor'>,
): Omit<ModerationMediaItem, 'tenant' | 'properties'> {
  const status = (['pending', 'approved', 'rejected'] as const).find(
    (s) => s === r.moderationStatus,
  )
  return {
    id: r.id,
    kind: r.kind === 'video' ? 'video' : 'image',
    status: status ?? 'pending',
    alertStatus: alertStatusOf(r.alertStatus),
    score: r.moderationScore === null ? null : Math.round(r.moderationScore * 1000) / 1000,
    reason: r.moderationReason,
    previewUrl: platformMediaPreview(r, storage),
    url: r.url,
    originalName: r.originalName,
    restorable: r.moderationStatus === 'rejected' && !!r.sourceKey,
    blocksPublication: r.moderationStatus === 'rejected' && r.blocksPublication,
    createdAt: iso(r.createdAt),
    moderatedAt: r.moderatedAt ? iso(r.moderatedAt) : null,
  }
}

/** Portada para la plataforma: pública si está publicada; la vista previa privada si está oculta. */
export async function coversOf(
  tx: Tx,
  storage: Pick<StorageService, 'urlFor'>,
  rows: Pick<PropertyRow, 'tenantId' | 'images'>[],
): Promise<Map<string, string>> {
  const urls = [...new Set(rows.map((r) => r.images[0]).filter((u): u is string => !!u))]
  if (urls.length === 0) return new Map()
  const media = await tx.select().from(propertyMedia).where(inArray(propertyMedia.url, urls))
  const out = new Map<string, string>()
  for (const u of urls) {
    const m = media.find((x) => x.url === u)
    if (!m) out.set(u, u)
    else {
      const preview = platformMediaPreview(m, storage)
      if (preview) out.set(u, preview)
    }
  }
  return out
}

export function toSummary(
  r: PropertyRow,
  t: ModerationTenantRef,
  mediaAlerts: number,
  cover: string | null,
): ModerationPropertySummary {
  return {
    id: r.id,
    tenant: t,
    propertyCode: r.propertyCode,
    title: r.title,
    propertyType: r.propertyType as PropertyType,
    operationType: r.operationType === 'rent' ? 'rent' : 'sale',
    price: Number(r.price),
    rentPrice: num(r.rentPrice),
    currency: r.currency,
    city: r.city,
    status: r.status as PropertyStatus,
    moderation: propertyModerationOf(r),
    alertStatus: alertStatusOf(r.alertStatus),
    coverUrl: cover,
    mediaAlerts,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  }
}

/**
 * Vuelve a mostrar una foto/video oculto (fue un error del filtro): queda publicable y listo
 * para procesarse de nuevo SIN clasificar. Requiere el original. si impedía publicar una
 * propiedad, esta se publica de nuevo sola (trigger de 0294).
 */
export async function restoreMediaRow(tx: Tx, actor: DecisionActor, m: MediaRow) {
  if (!m.sourceKey) return null
  const [row] = await tx
    .update(propertyMedia)
    .set({
      moderationStatus: 'approved',
      moderationReason: null,
      moderatedAt: new Date(),
      moderatedBy: actor.userId,
      // deja de impedir la publicación (la base vuelve a publicar la propiedad sola).
      blocksPublication: false,
      ...(m.alertStatus
        ? { alertStatus: 'reviewed', alertReviewedAt: new Date(), alertReviewedBy: actor.userId }
        : {}),
      status: 'processing',
      progress: 0,
      attempts: 0,
      error: null,
      thumbKey: null,
    })
    .where(and(eq(propertyMedia.id, m.id), eq(propertyMedia.moderationStatus, 'rejected')))
    .returning()
  if (!row) return null
  await actor.audit(tx, {
    tenantId: m.tenantId,
    action: 'property_media.moderation_unhidden',
    entity: 'property_media',
    entityId: m.id,
    diff: { kind: m.kind, score: m.moderationScore },
  })
  await publishEvent(tx, m.tenantId, 'property.media', {
    id: m.id,
    status: 'processing',
    progress: 0,
  })
  return row
}

/** Después de confirmar: borra la vista previa privada y encola el procesamiento. */
export async function afterMediaRestored(
  deps: QueueDeps,
  restored: { row: MediaRow; preview: string | null }[],
) {
  for (const { row, preview } of restored) {
    if (preview) await deps.storage.delete(preview).catch(() => {})
    await deps.integrations.queue.send(
      row.kind === 'video' ? MEDIA_JOB_NAMES.video : MEDIA_JOB_NAMES.image,
      { mediaId: row.id, tenantId: row.tenantId },
      { singletonKey: row.id },
    )
  }
}
