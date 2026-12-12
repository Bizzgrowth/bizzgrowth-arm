import {
  type MediaModeration,
  type ModerationFlag,
  PROPERTY_MODERATION_STATUSES,
  type PropertyMedia,
  type PropertyModeration,
} from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { Env } from '../../config/env'
import { properties } from '../../db/schema'
import type { DataAccess } from '../../db/tenant'
import type { ListingModerationRequest } from '../../integrations/ai/client'
import { type IntegrationsRuntime, JOB_NAMES } from '../../integrations/runtime'
import { auditSystem } from '../../lib/audit'
import { AppError } from '../../lib/errors'
import type { Logger } from '../../lib/logger'
import { publishEvent } from '../../realtime/hub'
import { moderatePropertyText, type PropertyTextInput } from './text'

/*
 * Moderación de contenido de las propiedades del lado de la inmobiliaria (→  * post-moderación): reglas de texto al guardar, segunda opinión de la IA en segundo plano y lo
 * que el panel ve. Ni el texto ni el precio retienen la publicación: sus hallazgos son ALERTAS
 * (la inmobiliaria las ve con qué hacer y se limpian solas al corregir el dato; la plataforma las
 * ve en su lista). Solo el texto obsceno no se guarda (422). La ÚNICA retención automática
 * es una foto/video con contenido adulto de alta confianza: la propiedad queda `blocked` (la base
 * lo mantiene, migración 0294) hasta quitarla o reemplazarla. La consola vive en `queue/`.
 */

/** Vista previa privada de un archivo oculto (ruta relativa a la API, con sesión). */
export const tenantPreviewPath = (mediaId: string) => `/v1/properties/media/${mediaId}/preview`
export const platformPreviewPath = (mediaId: string) =>
  `/platform/moderation/media/${mediaId}/preview`

const MEDIA_STATUSES = ['pending', 'approved', 'rejected'] as const

/** Lo que la inmobiliaria ve de la moderación de una foto/video. */
export function mediaModerationOf(r: {
  id: string
  moderationStatus: string
  moderationReason: string | null
  thumbKey: string | null
  tenantId: string
  blocksPublication: boolean
}): MediaModeration {
  const status = MEDIA_STATUSES.find((s) => s === r.moderationStatus) ?? 'pending'
  const quarantined = !!r.thumbKey?.startsWith(`${r.tenantId}/quarantine/`)
  return {
    status,
    reason: r.moderationReason,
    previewUrl: status === 'rejected' && quarantined ? tenantPreviewPath(r.id) : null,
    blocksPublication: status === 'rejected' && r.blocksPublication,
  }
}

/** Lo que la inmobiliaria ve de la moderación de una propiedad. */
export function propertyModerationOf(r: {
  moderationStatus: string
  moderationReason: string | null
  moderationFlags: ModerationFlag[] | null
  moderatedAt: Date | null
}): PropertyModeration {
  const status = PROPERTY_MODERATION_STATUSES.find((s) => s === r.moderationStatus) ?? 'approved'
  return {
    status,
    reason: status === 'hidden' ? r.moderationReason : null,
    flags: Array.isArray(r.moderationFlags) ? r.moderationFlags : [],
    moderatedAt: r.moderatedAt?.toISOString() ?? null,
    // Las fotos/videos que la bloquean los agrega quien tiene la multimedia (`withBlockedMedia`).
    blockedMedia: [],
  }
}

/**
 * señala en la moderación de la propiedad las fotos/videos que impiden publicarla, con la
 * multimedia que el listado o la ficha YA consultó (sin consultas extra).
 */
export function withBlockedMedia<
  T extends { moderation?: PropertyModeration; images: string[]; videos: string[] },
>(p: T, byUrl: { get(url: string): PropertyMedia | undefined }): T {
  if (p.moderation?.status !== 'blocked') return p
  const blockedMedia = [...p.images, ...p.videos].flatMap((u) => {
    const m = byUrl.get(u)
    return m?.moderation?.blocksPublication
      ? [{ id: m.id, kind: m.kind, previewUrl: m.moderation.previewUrl }]
      : []
  })
  return { ...p, moderation: { ...p.moderation, blockedMedia } }
}

// ------------------------------------------------------------------ reglas al guardar

/** Identidad de una alerta (las de IA, por su motivo: un motivo nuevo es una alerta nueva). */
const flagKey = (f: ModerationFlag) =>
  `${f.source}:${f.code}:${f.field ?? ''}${f.source === 'ai' ? `:${f.message}` : ''}`

/** Alertas (no consejos) de una lista de hallazgos. */
export const alertsOf = (flags: readonly ModerationFlag[]) =>
  flags.filter((f) => f.severity === 'warning')

/**
 * Estado de la alerta para la plataforma tras recalcular los hallazgos: sin alertas → null (se
 * limpió sola); alguna alerta nueva → `open` (sin revisar); las mismas de antes → undefined (no
 * cambia: si ya estaba revisada, sigue revisada).
 */
export function nextAlertStatus(
  flags: readonly ModerationFlag[],
  before: readonly ModerationFlag[] | null,
): 'open' | null | undefined {
  const now = alertsOf(flags)
  if (now.length === 0) return null
  const previous = new Set(alertsOf(before ?? []).map(flagKey))
  return now.some((f) => !previous.has(flagKey(f))) ? 'open' : undefined
}

export interface TextReview {
  /** Hallazgos a guardar (reglas nuevas + los de IA vigentes si el texto no cambió). */
  flags: ModerationFlag[]
  /** Alerta para la plataforma (`undefined` = no cambia). */
  alertStatus: 'open' | null | undefined
  /** ¿Cambió el texto que revisa la IA? (se encola su revisión). */
  textChanged: boolean
}

/**
 * Reglas locales sobre la propiedad tal como quedará. `block` → 422 (no se guarda). Lo demás se
 * guarda y se publica: las alertas (`warning`) quedan en la ficha y en la lista de la plataforma.
 */
export function reviewPropertyText(
  next: PropertyTextInput,
  before: (PropertyTextInput & { moderationFlags: ModerationFlag[] }) | null,
): TextReview {
  const rules = moderatePropertyText(next)
  const blocking = rules.filter((f) => f.severity === 'block')
  if (blocking.length) {
    throw new AppError(
      422,
      'CONTENT_NOT_ALLOWED',
      blocking[0]?.message ?? 'El contenido no se permite en el portal',
      blocking.map((f) => ({ path: [f.field ?? 'title'], message: f.message })),
    )
  }
  const textChanged =
    !before ||
    before.title !== next.title ||
    (before.description ?? null) !== (next.description ?? null) ||
    JSON.stringify(before.amenities ?? []) !== JSON.stringify(next.amenities ?? []) ||
    before.propertyType !== next.propertyType ||
    before.operationType !== next.operationType ||
    before.price !== next.price ||
    (before.rentPrice ?? null) !== (next.rentPrice ?? null)
  const keptAi = textChanged ? [] : (before?.moderationFlags ?? []).filter((f) => f.source === 'ai')
  const flags = [...rules, ...keptAi]
  return {
    flags,
    alertStatus: nextAlertStatus(flags, before?.moderationFlags ?? null),
    textChanged,
  }
}

// ------------------------------------------------------------------ revisión con IA

export interface AiReviewDeps {
  env: Pick<Env, 'MODERATION_AI_TEXT'>
  logger: Logger
  data: DataAccess
  integrations: Pick<IntegrationsRuntime, 'queue' | 'ai'>
}

/** ¿Está disponible la revisión con IA? (sin servicio de IA: solo reglas). */
export const aiReviewAvailable = (deps: Partial<AiReviewDeps>) =>
  !!deps.env?.MODERATION_AI_TEXT &&
  !!deps.integrations?.ai.configured &&
  typeof deps.integrations.ai.moderateListing === 'function'

/** Encola la revisión del texto con IA (una pendiente por propiedad). */
export async function enqueueAiReview(
  deps: Partial<AiReviewDeps>,
  tenantId: string,
  propertyId: string,
): Promise<void> {
  if (!aiReviewAvailable(deps) || !deps.integrations) return
  try {
    await deps.integrations.queue.send(
      JOB_NAMES.moderationText,
      { tenantId, propertyId },
      { singletonKey: propertyId, startAfterSeconds: 3 },
    )
  } catch (err) {
    deps.logger?.warn({ err, propertyId }, 'no se pudo encolar la revisión del texto con IA')
  }
}

/** Motivo de la IA en lenguaje simple, con qué hacer. */
const aiMessage = (reason: string) =>
  `Revisión automática: ${reason.trim().replace(/[.\s]+$/, '')}. Si es así, corrígelo; si no, ignora este aviso.`.slice(
    0,
    300,
  )

/**
 * Trabajo `moderation-text`: el modelo revisa título, descripción, amenidades y cifras. Nunca
 * oculta ni retiene nada: si lo considera dudoso, deja una ALERTA con el motivo. Si la IA
 * falla (sin clave, caída), se queda con las reglas.
 */
export async function runAiTextReview(
  deps: AiReviewDeps,
  job: { tenantId: string; propertyId: string },
): Promise<'ok' | 'flagged' | 'skipped'> {
  const ai = deps.integrations.ai
  if (!aiReviewAvailable(deps) || !ai.moderateListing) return 'skipped'
  const row = await deps.data.withSystem(
    async (tx) => {
      const [r] = await tx
        .select()
        .from(properties)
        .where(and(eq(properties.id, job.propertyId), eq(properties.tenantId, job.tenantId)))
      return r
    },
    { readOnly: true },
  )
  if (!row) return 'skipped'
  const req: ListingModerationRequest = {
    title: row.title,
    description: row.description,
    amenities: row.amenities,
    property_type: row.propertyType,
    operation_type: row.operationType,
    price: Number(row.price),
    rent_price: row.rentPrice === null ? null : Number(row.rentPrice),
    currency: row.currency,
    city: row.city,
    total_area: row.totalArea === null ? null : Number(row.totalArea),
    built_area: row.builtArea === null ? null : Number(row.builtArea),
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms === null ? null : Number(row.bathrooms),
  }
  let result: Awaited<ReturnType<NonNullable<typeof ai.moderateListing>>>
  try {
    result = await ai.moderateListing(req)
  } catch (err) {
    deps.logger.warn({ err, propertyId: row.id }, 'revisión de texto con IA no disponible')
    return 'skipped'
  }
  const aiFlags: ModerationFlag[] =
    result.verdict === 'ok'
      ? []
      : (result.reasons.length ? result.reasons : ['el anuncio podría ser inapropiado o engañoso'])
          .slice(0, 5)
          .map((reason) => ({
            code: result.verdict === 'block' ? 'ai_block' : 'ai_review',
            severity: 'warning' as const,
            field: null,
            message: aiMessage(reason),
            source: 'ai' as const,
          }))
  await deps.data.withSystem(async (tx) => {
    const before = row.moderationFlags ?? []
    const flags = [...before.filter((f) => f.source !== 'ai'), ...aiFlags]
    const alertStatus = nextAlertStatus(flags, before)
    const [updated] = await tx
      .update(properties)
      .set({
        moderationFlags: flags,
        ...(alertStatus === undefined
          ? {}
          : { alertStatus, alertReviewedAt: null, alertReviewedBy: null }),
      })
      // Si la editaron mientras tanto, la revisión de ese cambio ya está en cola y la reemplaza.
      .where(and(eq(properties.id, row.id), eq(properties.tenantId, row.tenantId)))
      .returning({ id: properties.id })
    if (!updated) return
    if (aiFlags.length) {
      await auditSystem(tx, {
        tenantId: row.tenantId,
        action: 'property.moderation_ai_flagged',
        entity: 'property',
        entityId: row.id,
        diff: { verdict: result.verdict, categories: result.categories.slice(0, 5) },
      })
    }
    await publishEvent(tx, row.tenantId, 'property.updated', { id: row.id, action: 'updated' })
  })
  return aiFlags.length ? 'flagged' : 'ok'
}
