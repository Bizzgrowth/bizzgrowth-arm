import {
  type ModerationDecisionInput,
  type ModerationPropertyDetail,
  type ModerationPropertyQuery,
  type ModerationPropertySummary,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import { and, asc, count, desc, eq, ilike, inArray, ne, or, type SQL } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { properties, propertyMedia, tenants } from '../../../db/schema'
import type { StorageService } from '../../../integrations/storage'
import { requestExternalSync } from '../../../lib/domain-events'
import { errors } from '../../../lib/errors'
import { publishEvent } from '../../../realtime/hub'
import {
  coversOf,
  type DecisionActor,
  escapeLike,
  mediaAlertsSql,
  mediaItemCore,
  num,
  platformMediaPreview,
  propertyAlertOpen,
  type QueueDeps,
  tenantRef,
  tenantRefColumns,
  toSummary,
} from './common'

// ------------------------------------------------------------------ propiedades

const viewWhere = (view: ModerationPropertyQuery['view']): SQL =>
  view === 'open'
    ? propertyAlertOpen
    : view === 'reviewed'
      ? eq(properties.alertStatus, 'reviewed')
      : // «Ocultas»: a mano por la plataforma o sin publicar por una foto para adultos.
        ne(properties.moderationStatus, 'approved')

export async function listProperties(
  deps: Pick<QueueDeps, 'data' | 'storage'>,
  q: ModerationPropertyQuery,
): Promise<Paginated<ModerationPropertySummary>> {
  return deps.data.withSystem(
    async (tx) => {
      const conds: SQL[] = [viewWhere(q.view)]
      if (q.tenantId) conds.push(eq(properties.tenantId, q.tenantId))
      if (q.q) {
        const p = `%${escapeLike(q.q)}%`
        const s = or(
          ilike(properties.title, p),
          ilike(properties.propertyCode, p),
          ilike(properties.city, p),
        )
        if (s) conds.push(s)
      }
      const where = and(...conds)
      const [rows, totals] = await Promise.all([
        tx
          .select({ p: properties, ...tenantRefColumns, mediaAlerts: mediaAlertsSql })
          .from(properties)
          .innerJoin(tenants, eq(tenants.id, properties.tenantId))
          .where(where)
          // Sin revisar: las más antiguas primero (cola). Revisadas u ocultas: las más recientes.
          .orderBy(
            q.view === 'open' ? asc(properties.updatedAt) : desc(properties.updatedAt),
            asc(properties.id),
          )
          .limit(q.pageSize)
          .offset((q.page - 1) * q.pageSize),
        tx.select({ n: count() }).from(properties).where(where),
      ])
      const covers = await coversOf(
        tx,
        deps.storage,
        rows.map((r) => r.p),
      )
      return paginated(
        rows.map((r) =>
          toSummary(
            r.p,
            tenantRef(r),
            Number(r.mediaAlerts),
            (r.p.images[0] && covers.get(r.p.images[0])) || null,
          ),
        ),
        totals[0]?.n ?? 0,
        q,
      )
    },
    { readOnly: true },
  )
}

async function detailIn(
  tx: Tx,
  storage: Pick<StorageService, 'urlFor'>,
  id: string,
): Promise<ModerationPropertyDetail> {
  const [r] = await tx
    .select({ p: properties, ...tenantRefColumns, mediaAlerts: mediaAlertsSql })
    .from(properties)
    .innerJoin(tenants, eq(tenants.id, properties.tenantId))
    .where(eq(properties.id, id))
  if (!r) throw errors.notFound('Propiedad')
  const p = r.p
  const urls = [...p.images, ...p.videos]
  const media = urls.length
    ? await tx
        .select()
        .from(propertyMedia)
        .where(and(eq(propertyMedia.tenantId, p.tenantId), inArray(propertyMedia.url, urls)))
    : []
  const byUrl = new Map(media.map((m) => [m.url, m]))
  const covers = await coversOf(tx, storage, [p])
  const gallery = [
    ...p.images.map((url) => ({ url, kind: 'image' as const })),
    ...p.videos.map((url) => ({ url, kind: 'video' as const })),
  ].map(({ url, kind }) => {
    const m = byUrl.get(url)
    return {
      url,
      kind,
      previewUrl: m ? platformMediaPreview(m, storage) : url,
      media: m ? mediaItemCore(m, storage) : null,
    }
  })
  return {
    ...toSummary(
      p,
      tenantRef(r),
      Number(r.mediaAlerts),
      (p.images[0] && covers.get(p.images[0])) || null,
    ),
    description: p.description,
    amenities: p.amenities,
    zone: p.zone,
    bedrooms: p.bedrooms,
    bathrooms: num(p.bathrooms),
    parkingSpots: p.parkingSpots,
    totalArea: num(p.totalArea),
    builtArea: num(p.builtArea),
    yearBuilt: p.yearBuilt,
    stratum: p.stratum,
    gallery,
  }
}

export async function getProperty(
  deps: Pick<QueueDeps, 'data' | 'storage'>,
  id: string,
): Promise<ModerationPropertyDetail> {
  return deps.data.withSystem((tx) => detailIn(tx, deps.storage, id), { readOnly: true })
}

const ACTIONS = {
  reviewed: 'property.moderation_reviewed',
  hide: 'property.moderation_hidden',
  unhide: 'property.moderation_unhidden',
} as const

/**
 * Decisión de la plataforma sobre una propiedad: marcar sus alertas como revisadas,
 * ocultarla del portal y del asistente con un motivo que ve la inmobiliaria, o volver a
 * mostrarla. Ocultar o mostrar también cuenta como revisar sus alertas. Todo queda auditado.
 */
export async function decideProperty(
  deps: QueueDeps,
  actor: DecisionActor,
  id: string,
  input: ModerationDecisionInput,
): Promise<ModerationPropertyDetail> {
  await deps.data.withSystem(async (tx) => {
    const [before] = await tx.select().from(properties).where(eq(properties.id, id)).for('update')
    if (!before) throw errors.notFound('Propiedad')
    const now = new Date()
    const reviewAlerts = before.alertStatus
      ? { alertStatus: 'reviewed', alertReviewedAt: now, alertReviewedBy: actor.userId }
      : {}
    if (input.decision === 'reviewed') {
      if (before.alertStatus !== 'open') {
        throw errors.invalidState('La propiedad no tiene alertas sin revisar')
      }
      await tx.update(properties).set(reviewAlerts).where(eq(properties.id, id))
    } else if (input.decision === 'hide') {
      if (before.moderationStatus === 'hidden') {
        throw errors.invalidState('La propiedad ya está oculta')
      }
      await tx
        .update(properties)
        .set({
          moderationStatus: 'hidden',
          moderationReason: input.reason ?? null,
          moderatedAt: now,
          moderatedBy: actor.userId,
          ...reviewAlerts,
        })
        .where(eq(properties.id, id))
    } else {
      if (before.moderationStatus !== 'hidden') {
        throw errors.invalidState('La propiedad no está oculta')
      }
      await tx
        .update(properties)
        .set({
          moderationStatus: 'approved',
          moderationReason: null,
          moderatedAt: now,
          moderatedBy: actor.userId,
          ...reviewAlerts,
        })
        .where(eq(properties.id, id))
    }
    await actor.audit(tx, {
      tenantId: before.tenantId,
      action: ACTIONS[input.decision],
      entity: 'property',
      entityId: id,
      diff: {
        title: before.title,
        alerts: before.moderationFlags.filter((f) => f.severity === 'warning').map((f) => f.code),
        ...(input.reason ? { reason: input.reason } : {}),
      },
    })
    await publishEvent(tx, before.tenantId, 'property.updated', { id, action: 'updated' })
    // oculta → se retira de Wasi; vuelve a mostrarse → se publica de nuevo.
    if (input.decision !== 'reviewed') {
      await requestExternalSync(tx, before.tenantId, 'property', id)
    }
  })
  return getProperty(deps, id)
}
