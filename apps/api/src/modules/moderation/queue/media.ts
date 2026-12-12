import {
  type ModerationAlertCount,
  type ModerationDecisionInput,
  type ModerationMediaItem,
  type ModerationMediaQuery,
  type ModerationOverview,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import { and, arrayOverlaps, asc, count, desc, eq, or, type SQL } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { properties, propertyMedia, tenants } from '../../../db/schema'
import type { StorageService } from '../../../integrations/storage'
import { requestExternalSyncWhere } from '../../../lib/domain-events'
import { errors } from '../../../lib/errors'
import { publishEvent } from '../../../realtime/hub'
import { keysOf } from '../../property-media/mappers'
import { PROCESSED_URL_RE } from '../../public/service'
import {
  afterMediaRestored,
  type DecisionActor,
  type MediaRow,
  mediaAlertOpen,
  mediaItemCore,
  propertyAlertOpen,
  type QueueDeps,
  restoreMediaRow,
  tenantRef,
  tenantRefColumns,
} from './common'

// ------------------------------------------------------------------ multimedia

type MediaWithTenant = { m: MediaRow } & Parameters<typeof tenantRef>[0]

/** Filas → elementos de la lista, con las propiedades del tenant que usan cada archivo. */
async function mediaItems(
  tx: Tx,
  storage: Pick<StorageService, 'urlFor'>,
  rows: MediaWithTenant[],
): Promise<ModerationMediaItem[]> {
  const byTenant = new Map<string, string[]>()
  for (const r of rows) byTenant.set(r.m.tenantId, [...(byTenant.get(r.m.tenantId) ?? []), r.m.url])
  const refs: { tenantId: string; url: string; id: string; title: string }[] = []
  for (const [tenantId, urls] of byTenant) {
    const found = await tx
      .select({
        id: properties.id,
        title: properties.title,
        images: properties.images,
        videos: properties.videos,
      })
      .from(properties)
      .where(
        and(
          eq(properties.tenantId, tenantId),
          or(arrayOverlaps(properties.images, urls), arrayOverlaps(properties.videos, urls)),
        ),
      )
    for (const p of found) {
      for (const url of urls) {
        if (p.images.includes(url) || p.videos.includes(url))
          refs.push({ tenantId, url, id: p.id, title: p.title })
      }
    }
  }
  return rows.map((r) => ({
    ...mediaItemCore(r.m, storage),
    tenant: tenantRef(r),
    properties: refs
      .filter((x) => x.tenantId === r.m.tenantId && x.url === r.m.url)
      .map(({ id, title }) => ({ id, title })),
  }))
}

const viewWhere = (view: ModerationMediaQuery['view']): SQL =>
  view === 'open'
    ? mediaAlertOpen
    : view === 'reviewed'
      ? eq(propertyMedia.alertStatus, 'reviewed')
      : eq(propertyMedia.moderationStatus, 'rejected')

export async function listMedia(
  deps: Pick<QueueDeps, 'data' | 'storage'>,
  q: ModerationMediaQuery,
): Promise<Paginated<ModerationMediaItem>> {
  return deps.data.withSystem(
    async (tx) => {
      const conds: SQL[] = [viewWhere(q.view)]
      if (q.tenantId) conds.push(eq(propertyMedia.tenantId, q.tenantId))
      const where = and(...conds)
      const [rows, totals] = await Promise.all([
        tx
          .select({ m: propertyMedia, ...tenantRefColumns })
          .from(propertyMedia)
          .innerJoin(tenants, eq(tenants.id, propertyMedia.tenantId))
          .where(where)
          .orderBy(
            q.view === 'open' ? asc(propertyMedia.createdAt) : desc(propertyMedia.updatedAt),
            asc(propertyMedia.id),
          )
          .limit(q.pageSize)
          .offset((q.page - 1) * q.pageSize),
        tx.select({ n: count() }).from(propertyMedia).where(where),
      ])
      return paginated(await mediaItems(tx, deps.storage, rows), totals[0]?.n ?? 0, q)
    },
    { readOnly: true },
  )
}

async function mediaItemById(
  tx: Tx,
  storage: Pick<StorageService, 'urlFor'>,
  id: string,
): Promise<ModerationMediaItem> {
  const rows = await tx
    .select({ m: propertyMedia, ...tenantRefColumns })
    .from(propertyMedia)
    .innerJoin(tenants, eq(tenants.id, propertyMedia.tenantId))
    .where(eq(propertyMedia.id, id))
  const [item] = await mediaItems(tx, storage, rows)
  if (!item) throw errors.notFound('Archivo')
  return item
}

/** Archivos que se borran tras confirmar y vista previa privada que se crea (ocultar a mano). */
interface AfterCommit {
  delete: string[]
  /** Copia de la miniatura pública a la cuarentena (evidencia para la plataforma). */
  preview: { from: string; to: string } | null
  restored: { row: MediaRow; preview: string | null }[]
}

const quarantineKey = (m: Pick<MediaRow, 'tenantId' | 'id'>) =>
  `${m.tenantId}/quarantine/${m.id}/preview.webp`

/**
 * Decisión de la plataforma sobre una foto/video:
 *  - `reviewed`: alerta revisada. Si estaba oculta por el filtro, se confirma: se borra el
 *    original (ya no se podrá volver a mostrar). si impide publicar su propiedad, lo sigue
 *    impidiendo hasta que la inmobiliaria la quite o la reemplace (sin acción obligatoria).
 *  - `hide`: ocultar a mano una publicada (motivo que ve la inmobiliaria): se borran sus
 *    versiones públicas y queda una vista previa privada.
 *  - `unhide`: volver a mostrar una oculta (fue un error): se procesa de nuevo sin clasificar.
 */
export async function decideMedia(
  deps: QueueDeps,
  actor: DecisionActor,
  id: string,
  input: ModerationDecisionInput,
): Promise<ModerationMediaItem> {
  const after: AfterCommit = { delete: [], preview: null, restored: [] }
  await deps.data.withSystem(async (tx) => {
    const [m] = await tx.select().from(propertyMedia).where(eq(propertyMedia.id, id)).for('update')
    if (!m) throw errors.notFound('Archivo')
    const now = new Date()
    const reviewAlert = m.alertStatus
      ? { alertStatus: 'reviewed', alertReviewedAt: now, alertReviewedBy: actor.userId }
      : {}
    if (input.decision === 'unhide') {
      if (m.moderationStatus !== 'rejected') throw errors.invalidState('El archivo no está oculto')
      if (!m.sourceKey) {
        throw errors.invalidState(
          'Ya no se conserva el original: la inmobiliaria debe subir el archivo de nuevo',
        )
      }
      const row = await restoreMediaRow(tx, actor, m)
      if (row) after.restored.push({ row, preview: m.thumbKey })
      // la foto vuelve a poder ir a Wasi con su propiedad.
      await requestExternalSyncWhere(tx, m.tenantId, { imageUrl: m.url })
      return
    }
    if (input.decision === 'reviewed') {
      if (m.alertStatus !== 'open')
        throw errors.invalidState('El archivo no tiene alerta sin revisar')
      const confirmHidden = m.moderationStatus === 'rejected' && !!m.sourceKey
      await tx
        .update(propertyMedia)
        .set({ ...reviewAlert, ...(confirmHidden ? { sourceKey: null } : {}) })
        .where(eq(propertyMedia.id, id))
      if (confirmHidden && m.sourceKey) after.delete.push(m.sourceKey)
    } else {
      // Solo lo subido y procesado por la plataforma: una URL heredada o del seed no tiene
      // versiones propias que retirar (el catálogo la publica tal cual); se oculta la propiedad.
      if (!PROCESSED_URL_RE.test(m.url)) {
        throw errors.invalidState(
          'Este archivo no se subió a la plataforma: oculta la propiedad o pide quitarlo',
        )
      }
      if (m.moderationStatus !== 'approved' || m.status !== 'ready') {
        throw errors.invalidState(
          m.moderationStatus === 'rejected'
            ? 'El archivo ya está oculto'
            : 'El archivo aún se procesa',
        )
      }
      const preview = m.thumbKey ? { from: m.thumbKey, to: quarantineKey(m) } : null
      await tx
        .update(propertyMedia)
        .set({
          moderationStatus: 'rejected',
          moderationReason: input.reason ?? null,
          moderatedAt: now,
          moderatedBy: actor.userId,
          // la ocultación manual de un archivo no impide publicar la propiedad.
          blocksPublication: false,
          ...reviewAlert,
          thumbKey: preview?.to ?? null,
          posterKey: null,
          whatsappKey: null,
          hlsKey: null,
          variants: [],
        })
        .where(eq(propertyMedia.id, id))
      after.preview = preview
      // Versiones públicas (menos el original, que ya no existe tras procesar).
      after.delete.push(...keysOf({ ...m, sourceKey: null }))
      // la foto deja de ir a Wasi.
      await requestExternalSyncWhere(tx, m.tenantId, { imageUrl: m.url })
    }
    await actor.audit(tx, {
      tenantId: m.tenantId,
      action:
        input.decision === 'hide'
          ? 'property_media.moderation_hidden'
          : 'property_media.moderation_reviewed',
      entity: 'property_media',
      entityId: id,
      diff: {
        kind: m.kind,
        score: m.moderationScore,
        ...(input.reason ? { reason: input.reason } : {}),
      },
    })
    await publishEvent(tx, m.tenantId, 'property.media', {
      id,
      status: m.status === 'failed' ? 'failed' : m.status === 'ready' ? 'ready' : 'processing',
      progress: m.progress,
    })
  })
  if (after.preview) {
    const bytes = await deps.storage.readHead(after.preview.from, 2 * 1024 * 1024).catch(() => null)
    if (bytes) await deps.storage.put(after.preview.to, bytes, 'image/webp').catch(() => {})
  }
  for (const key of after.delete) {
    await (key.endsWith('/')
      ? deps.storage.deletePrefix(key.slice(0, -1))
      : deps.storage.delete(key)
    ).catch(() => {})
  }
  await afterMediaRestored(deps, after.restored)
  return deps.data.withSystem((tx) => mediaItemById(tx, deps.storage, id), { readOnly: true })
}

/** Vista previa privada para la plataforma (cualquier tenant). */
export async function mediaPreview(
  deps: Pick<QueueDeps, 'data' | 'storage'>,
  id: string,
): Promise<Uint8Array> {
  const [m] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ tenantId: propertyMedia.tenantId, thumbKey: propertyMedia.thumbKey })
        .from(propertyMedia)
        .where(eq(propertyMedia.id, id)),
    { readOnly: true },
  )
  if (!m?.thumbKey?.startsWith(`${m.tenantId}/quarantine/`)) throw errors.notFound('Archivo')
  const bytes = await deps.storage.readHead(m.thumbKey, 2 * 1024 * 1024)
  if (!bytes) throw errors.notFound('Archivo')
  return bytes
}

/** Alertas sin revisar (consulta barata: dos conteos sobre índices parciales). */
export async function alertCountIn(tx: Tx): Promise<ModerationAlertCount> {
  const [p] = await tx.select({ n: count() }).from(properties).where(propertyAlertOpen)
  const [m] = await tx.select({ n: count() }).from(propertyMedia).where(mediaAlertOpen)
  const props = Number(p?.n ?? 0)
  const media = Number(m?.n ?? 0)
  return { total: props + media, properties: props, media }
}

export async function alertCount(deps: Pick<QueueDeps, 'data'>): Promise<ModerationAlertCount> {
  return deps.data.withSystem(alertCountIn, { readOnly: true })
}

/** Conteos para el resumen de la consola (nombres de ahora, alertas sin revisar). */
export async function moderationOverview(tx: Tx): Promise<ModerationOverview> {
  const c = await alertCountIn(tx)
  return { pendingProperties: c.properties, mediaInReview: c.media }
}
