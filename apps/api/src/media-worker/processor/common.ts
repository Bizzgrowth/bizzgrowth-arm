import { and, eq } from 'drizzle-orm'
import type { Env } from '../../config/env'
import type { Tx } from '../../db/client'
import { propertyMedia, type StoredMediaVariant } from '../../db/schema'
import type { StorageService } from '../../integrations/storage'
import type { Logger } from '../../lib/logger'
import { publishEvent } from '../../realtime/hub'
import { decide, type ModerationVerdict, maxScore, type NsfwClassifier } from '../moderation'

// Piezas comunes del procesamiento (dependencias, límites, guardado de estado y moderación).

type LimitEnv = Pick<
  Env,
  | 'MEDIA_IMAGE_MAX_MEGAPIXELS'
  | 'MEDIA_VIDEO_MAX_SECONDS'
  | 'MEDIA_VIDEO_MAX_SIDE'
  | 'MEDIA_VIDEO_MAX_FRAMES'
  | 'MEDIA_IMAGE_TIMEOUT_MS'
  | 'MODERATION_NSFW_REVIEW'
  | 'MODERATION_NSFW_REJECT'
  | 'MODERATION_VIDEO_FRAMES'
>

/** Valores por defecto (los mismos de `config/env.ts`) para quien no los pase (pruebas). */
const LIMIT_DEFAULTS: LimitEnv = {
  MEDIA_IMAGE_MAX_MEGAPIXELS: 100,
  MEDIA_VIDEO_MAX_SECONDS: 1800,
  MEDIA_VIDEO_MAX_SIDE: 8192,
  MEDIA_VIDEO_MAX_FRAMES: 216_000,
  MEDIA_IMAGE_TIMEOUT_MS: 300_000,
  MODERATION_NSFW_REVIEW: 0.4,
  MODERATION_NSFW_REJECT: 0.8,
  MODERATION_VIDEO_FRAMES: 6,
}

export interface WorkerDeps {
  env: Pick<
    Env,
    'MEDIA_VIDEO_PRESET' | 'MEDIA_VIDEO_CRF' | 'MEDIA_FFMPEG_THREADS' | 'MEDIA_TMP_DIR'
  > &
    Partial<LimitEnv>
  logger: Logger
  storage: StorageService
  withSystem: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>
  /** ffmpeg con `zscale` + `tonemap` (HDR → SDR). */
  hdrTonemap: boolean
  /**
   * Clasificador de contenido adulto. `null` = configurado pero no disponible (todo lo nuevo se
   * publica con una alerta para la plataforma); ausente (`undefined`) = moderación de multimedia
   * desactivada (solo pruebas de conversión).
   */
  classifier?: NsfwClassifier | null
  /** Tope de la versión para WhatsApp (pruebas; por defecto 15,2 MB). */
  whatsappTargetBytes?: number
  signal?: AbortSignal
}

export interface MediaJob {
  mediaId: string
  tenantId: string
}

export const MAX_ATTEMPTS = 3
export const IMAGE_MAX = 2560
export const THUMB_MAX = 640
export const POSTER_MAX = 1280

export type Row = typeof propertyMedia.$inferSelect

export function limitsOf(deps: WorkerDeps): LimitEnv {
  const out: LimitEnv = { ...LIMIT_DEFAULTS }
  for (const k of Object.keys(LIMIT_DEFAULTS) as (keyof LimitEnv)[]) {
    const v = deps.env[k]
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
  }
  return out
}

export async function update(
  deps: WorkerDeps,
  row: Pick<Row, 'id' | 'tenantId'>,
  values: Partial<typeof propertyMedia.$inferInsert>,
  onlyProcessing = true,
): Promise<boolean> {
  return deps.withSystem(async (tx) => {
    const updated = await tx
      .update(propertyMedia)
      .set(values)
      .where(
        and(
          eq(propertyMedia.id, row.id),
          eq(propertyMedia.tenantId, row.tenantId),
          onlyProcessing ? eq(propertyMedia.status, 'processing') : undefined,
        ),
      )
      .returning({ status: propertyMedia.status, progress: propertyMedia.progress })
    const r = updated[0]
    if (r) {
      await publishEvent(tx, row.tenantId, 'property.media', {
        id: row.id,
        status: r.status === 'ready' ? 'ready' : r.status === 'failed' ? 'failed' : 'processing',
        progress: r.progress,
      })
    }
    return !!r
  })
}

/** Progreso limitado: como mucho cada 2 s y solo si avanzó al menos 2 puntos. */
export function progressReporter(deps: WorkerDeps, row: Row) {
  let last = -1
  let lastAt = 0
  let pending: Promise<unknown> = Promise.resolve()
  return {
    report(percent: number) {
      const p = Math.max(0, Math.min(99, Math.round(percent)))
      const now = Date.now()
      if (p - last < 2 || now - lastAt < 2000) return
      last = p
      lastAt = now
      pending = pending
        .then(() => update(deps, row, { progress: p }))
        .catch((err) => deps.logger.warn({ err }, 'no se pudo guardar el progreso'))
    },
    flush: () => pending,
  }
}

export const dirOf = (row: Row) => `${row.tenantId}/properties/${row.id}`

/** Clave PRIVADA (nunca la sirven Caddy ni `/media`) de la vista previa de lo oculto. */
export const quarantineKeyOf = (row: Pick<Row, 'tenantId' | 'id'>) =>
  `${row.tenantId}/quarantine/${row.id}/preview.webp`

/** Resultado del procesamiento (columnas a guardar). */
export interface Processed {
  storageKey: string
  thumbKey: string | null
  posterKey: string | null
  whatsappKey: string | null
  variants: StoredMediaVariant[]
  hlsKey: string | null
  width: number
  height: number
  durationMs: number | null
  outputBytes: number | null
  moderationStatus: ModerationVerdict['status']
  moderationScore: number | null
  moderationReason: string | null
  moderatedAt: Date | null
  /** alerta para la plataforma (`open`); undefined = no cambia (reproceso). */
  alertStatus?: 'open' | null
  /**
   * contenido adulto de alta confianza → la propiedad que lo use NO se publica (la base la
   * pasa a `blocked` con un trigger y la devuelve a `approved` al quitar el archivo).
   */
  blocksPublication: boolean
  /**
   * El original se conserva (oculta por el filtro: si la plataforma ve que fue un error, la
   * vuelve a mostrar y se procesa de nuevo sin clasificar).
   */
  keepSource: boolean
}

/** Campos de moderación de lo que se publica (clasificado ahora o publicado antes). */
export function approvedFields(row: Row, verdict: ModerationVerdict | null) {
  return verdict
    ? {
        moderationStatus: 'approved' as const,
        moderationScore: verdict.score,
        moderationReason: verdict.reason,
        moderatedAt: new Date(),
        alertStatus: verdict.alert ? ('open' as const) : null,
        blocksPublication: false,
        keepSource: false,
      }
    : {
        // Ya publicada (la plataforma la volvió a mostrar, o sin moderación): se conserva todo.
        moderationStatus: 'approved' as const,
        moderationScore: row.moderationScore,
        moderationReason: row.moderationReason,
        moderatedAt: row.moderatedAt,
        blocksPublication: false,
        keepSource: false,
      }
}

/** ¿Hay que clasificar? No si ya está publicada (aprobada) o la moderación está desactivada. */
export const needsModeration = (deps: WorkerDeps, row: Row) =>
  deps.classifier !== undefined && row.moderationStatus !== 'approved'

/** Clasifica cuadros (sin clasificador disponible: publicada con alerta). */
export async function classify(
  deps: WorkerDeps,
  kind: 'image' | 'video',
  frames: (() => Promise<Uint8Array>)[],
): Promise<{ verdict: ModerationVerdict; index: number }> {
  const l = limitsOf(deps)
  const thresholds = { review: l.MODERATION_NSFW_REVIEW, reject: l.MODERATION_NSFW_REJECT }
  if (!deps.classifier) return { verdict: decide(null, thresholds, kind), index: 0 }
  const { score, index } = await maxScore(deps.classifier, frames, deps.logger)
  return { verdict: decide(score, thresholds, kind), index: Math.max(0, index) }
}

/** Oculta (contenido adulto de alta confianza): solo la vista previa privada; nada público. */
export async function quarantine(
  deps: WorkerDeps,
  row: Row,
  preview: string | null,
  verdict: ModerationVerdict,
  dims: { width: number; height: number; durationMs: number | null },
): Promise<Processed> {
  let thumbKey: string | null = null
  if (preview) {
    try {
      const stored = await deps.storage.putFile(quarantineKeyOf(row), preview, 'image/webp', {
        move: true,
      })
      thumbKey = stored.key
    } catch (err) {
      deps.logger.warn({ err, mediaId: row.id }, 'no se pudo guardar la vista previa privada')
    }
  }
  return {
    storageKey: row.storageKey,
    thumbKey,
    posterKey: null,
    whatsappKey: null,
    variants: [],
    hlsKey: null,
    width: dims.width,
    height: dims.height,
    durationMs: dims.durationMs,
    outputBytes: null,
    moderationStatus: verdict.status,
    moderationScore: verdict.score,
    moderationReason: verdict.reason,
    moderatedAt: new Date(),
    alertStatus: 'open',
    blocksPublication: true,
    keepSource: true,
  }
}
