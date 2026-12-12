import {
  COPILOT_IMAGE_USD_1K,
  type CopilotImagesConfig,
  type CopilotImagesState,
  type CopilotPhotoVersion,
  type CopilotPhotoVersions,
  copilotImagesConfigSchema,
  defaultCopilotImagesConfig,
} from '@inmobiliaria/contracts'
import { and, asc, desc, eq, gte, inArray, or, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { copilotImageEvents, copilotImages, copilotMembers, messageFormats } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import * as propertiesRepo from '../properties/repo'

/*
 * PANEL de las imágenes con IA del copiloto:
 *   - «Imágenes con IA» (Configuración › Notificaciones › Copiloto del equipo): interruptor, topes
 *     diarios, fotos por envío y días de las vistas previas; en `message_formats` (kind
 *     `copilot_images`, RLS, solo admins), auditado. Sin fila = apagado y valores por defecto.
 *   - Historial de VERSIONES de una foto (ficha de la propiedad): la original, las vistas previas
 *     que salieron de ella y cuál quedó guardada. Lo ve quien ve propiedades; los archivos son
 *     privados del chat (la API los firma para quien puede leer los chats).
 */

const KIND = 'copilot_images'

async function readRow(tx: Tx, tenantId: string) {
  const [row] = await tx
    .select({ config: messageFormats.config, updatedAt: messageFormats.updatedAt })
    .from(messageFormats)
    .where(and(eq(messageFormats.tenantId, tenantId), eq(messageFormats.kind, KIND)))
  return row ?? null
}

const parse = (raw: unknown): CopilotImagesConfig => {
  const r = copilotImagesConfigSchema.safeParse(raw ?? {})
  return r.success ? r.data : defaultCopilotImagesConfig()
}

export async function getImagesState(scope: Scope, now: Date): Promise<CopilotImagesState> {
  const tenantId = scope.auth.tenant.id
  const since = new Date(now.getTime() - 24 * 3_600_000)
  return scope.db.read(async (tx) => {
    const row = await readRow(tx, tenantId)
    const [used] = await tx
      .select({
        n: sql<number>`count(*)::int`,
        cost: sql<number>`coalesce(sum(${copilotImages.costUsd}), 0)::float8`,
      })
      .from(copilotImages)
      .where(
        and(
          inArray(copilotImages.kind, ['edit', 'create']),
          inArray(copilotImages.status, ['preview', 'blocked']),
          gte(copilotImages.createdAt, since),
        ),
      )
    return {
      config: parse(row?.config),
      updatedAt: row?.updatedAt.toISOString() ?? null,
      usedToday: used?.n ?? 0,
      costTodayUsd: Math.round((used?.cost ?? 0) * 10_000) / 10_000,
      usdPerImage: COPILOT_IMAGE_USD_1K,
    }
  })
}

export async function putImagesConfig(
  scope: Scope,
  input: CopilotImagesConfig,
  now: Date,
): Promise<CopilotImagesState> {
  const tenantId = scope.auth.tenant.id
  await scope.db.run(async (tx) => {
    const before = await readRow(tx, tenantId)
    const prev = parse(before?.config)
    await tx
      .insert(messageFormats)
      .values({ tenantId, kind: KIND, config: input })
      .onConflictDoUpdate({
        target: [messageFormats.tenantId, messageFormats.kind],
        set: { config: input },
      })
    const diff: Record<string, unknown> = { first_save: !before }
    for (const k of Object.keys(input) as (keyof CopilotImagesConfig)[]) {
      if (prev[k] !== input[k]) diff[k] = { from: prev[k], to: input[k] }
    }
    await audit(tx, scope, {
      action: 'copilot.images_updated',
      entity: 'message_formats',
      entityId: tenantId,
      diff,
    })
  })
  return getImagesState(scope, now)
}

/** Versiones de una foto de una propiedad (de la original a la más reciente). */
export async function photoVersions(
  scope: Scope,
  q: { propertyId: string; url: string },
  urlFor: (key: string) => string,
): Promise<CopilotPhotoVersions> {
  return scope.db.read(async (tx) => {
    const p = await propertiesRepo.findById(tx, q.propertyId)
    if (!p) throw errors.notFound('Propiedad')
    const events = await tx
      .select()
      .from(copilotImageEvents)
      .where(
        and(
          eq(copilotImageEvents.propertyId, p.id),
          or(eq(copilotImageEvents.savedUrl, q.url), eq(copilotImageEvents.replacedUrl, q.url)),
        ),
      )
      .orderBy(desc(copilotImageEvents.createdAt))
    const saved = events.find((e) => e.kind === 'saved' && e.savedUrl === q.url)
    const origin = saved?.replacedUrl ?? q.url
    const rows = await tx
      .select({ v: copilotImages, memberName: copilotMembers.name })
      .from(copilotImages)
      .leftJoin(copilotMembers, eq(copilotMembers.id, copilotImages.memberId))
      .where(
        and(
          eq(copilotImages.propertyId, p.id),
          inArray(copilotImages.sourceUrl, [...new Set([origin, q.url])]),
          eq(copilotImages.status, 'preview'),
        ),
      )
      .orderBy(asc(copilotImages.createdAt))
      .limit(50)
    const expired = rows.length
      ? new Set(
          (
            await tx
              .select({ id: copilotImageEvents.imageId })
              .from(copilotImageEvents)
              .where(
                and(
                  eq(copilotImageEvents.kind, 'expired'),
                  inArray(
                    copilotImageEvents.imageId,
                    rows.map((r) => r.v.id),
                  ),
                ),
              )
          ).map((r) => r.id),
        )
      : new Set<string>()
    const numberOf = new Map(rows.map((r) => [r.v.id, r.v.number]))
    const original: CopilotPhotoVersion = {
      id: 'original',
      number: null,
      basedOn: null,
      state: 'original',
      instruction: null,
      url: origin,
      aspectRatio: null,
      width: null,
      height: null,
      model: null,
      costUsd: null,
      memberName: null,
      createdAt: null,
    }
    const versions = rows.map(({ v, memberName }): CopilotPhotoVersion => {
      const gone = expired.has(v.id) || !v.storageKey
      return {
        id: v.id,
        number: v.number,
        basedOn: v.parentId ? (numberOf.get(v.parentId) ?? null) : null,
        state: saved?.imageId === v.id ? 'saved' : gone ? 'expired' : 'preview',
        instruction: v.instruction,
        url: saved?.imageId === v.id ? q.url : gone || !v.storageKey ? null : urlFor(v.storageKey),
        aspectRatio: v.aspectRatio,
        width: v.width,
        height: v.height,
        model: v.model,
        costUsd: v.costUsd,
        memberName,
        createdAt: v.createdAt.toISOString(),
      }
    })
    return { propertyId: p.id, photoUrl: q.url, versions: [original, ...versions] }
  })
}
