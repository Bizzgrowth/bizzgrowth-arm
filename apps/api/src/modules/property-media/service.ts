import { randomUUID } from 'node:crypto'
import {
  type Deleted,
  detectPropertyMedia,
  type MediaKind,
  type MediaUploadResult,
  PROPERTY_SIMPLE_UPLOAD_MAX_BYTES,
  type PropertyMedia,
  propertyMediaMaxBytes,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import type { DataAccess } from '../../db/tenant'
import { type JobQueue, MEDIA_JOB_NAMES } from '../../integrations/runtime'
import { EXT_BY_MIME, type StorageService } from '../../integrations/storage'
import { audit } from '../../lib/audit'
import { AppError, errors } from '../../lib/errors'
import { safeFileName } from '../../lib/file-name'
import type { Logger } from '../../lib/logger'
import { actorUserId, type Scope } from '../../lib/scope'
import { keysOf, toPropertyMedia } from './mappers'
import { realMediaType, UNSUPPORTED_TYPE_MESSAGE } from './real-type'
import * as repo from './repo'
import type { MediaUploads } from './uploads'

/*
 * Multimedia de propiedades: registro de archivos subidos, estado del procesamiento,
 * reintento, descarte y limpieza. El procesamiento (ffmpeg/libvips) NO ocurre aquí: se encola
 * en `media-image`/`media-video` y lo hace el servicio `media` (src/media-worker).
 *
 * Disposición en storage (`<tenant>/properties/<mediaId>/…`):
 *   source.<ext>   original subido (se borra al terminar bien)
 *   image.webp     foto optimizada (≤ 2560 px, sin metadatos/GPS)       → `url`
 *   video.mp4      H.264/AAC ≤ 1080p con faststart                       → `url`
 *   thumb.webp     miniatura (640 px)        poster.webp   póster del video
 *   whatsapp.mp4   versión ≤ 16 MB para WhatsApp (si se pudo)
 */

export interface MediaDeps {
  storage: StorageService
  logger: Logger
  data: DataAccess
  integrations: { queue: JobQueue }
}

const NOT_FOUND = 'Archivo'

/** Clave de la versión principal según el tipo. */
export function mainKeyOf(tenantId: string, mediaId: string, kind: MediaKind): string {
  return `${tenantId}/properties/${mediaId}/${kind === 'video' ? 'video.mp4' : 'image.webp'}`
}

const sourceKeyOf = (tenantId: string, mediaId: string, mime: string) =>
  `${tenantId}/properties/${mediaId}/source.${EXT_BY_MIME[mime] ?? 'bin'}`

/** Encola el procesamiento (una sola vez por archivo). */
export async function enqueueProcessing(
  deps: Pick<MediaDeps, 'integrations'>,
  row: { id: string; tenantId: string; kind: string },
): Promise<void> {
  await deps.integrations.queue.send(
    row.kind === 'video' ? MEDIA_JOB_NAMES.video : MEDIA_JOB_NAMES.image,
    { mediaId: row.id, tenantId: row.tenantId },
    { singletonKey: row.id },
  )
}

const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505'

interface RegisterInput {
  mediaId: string
  kind: MediaKind
  mime: string
  sizeBytes: number
  originalName: string | null
  sourceKey: string
  uploadId: string | null
}

/**
 * Verifica la firma real del original, crea el registro (`processing`) y encola. Si el
 * contenido no coincide con el tipo, borra el original y responde 415. El MIME guardado es el
 * de la FIRMA, no el que declaró el navegador.
 */
async function registerMedia(
  deps: MediaDeps,
  scope: Scope,
  input: RegisterInput,
): Promise<PropertyMedia> {
  const tenantId = scope.auth.tenant.id
  const head = await deps.storage.readHead(input.sourceKey, 512)
  const real = head
    ? realMediaType(head, input.kind, input.mime)
    : { ok: false as const, message: 'El archivo está vacío' }
  if (!real.ok) {
    await deps.storage.delete(input.sourceKey).catch(() => {})
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', real.message)
  }
  const storageKey = mainKeyOf(tenantId, input.mediaId, input.kind)
  let row: repo.MediaRow
  try {
    row = await scope.db.run(async (tx) => {
      const created = await repo.insert(tx, {
        id: input.mediaId,
        tenantId,
        kind: input.kind,
        status: 'processing',
        url: deps.storage.urlFor(storageKey),
        storageKey,
        sourceKey: input.sourceKey,
        uploadId: input.uploadId,
        originalName: safeFileName(input.originalName),
        mimeType: real.mime,
        sizeBytes: input.sizeBytes,
        createdBy: actorUserId(scope),
        // sin clasificar hasta que el servicio `media` la analice (la base lo impone).
        moderationStatus: 'pending',
      })
      await audit(tx, scope, {
        action: 'property_media.uploaded',
        entity: 'property_media',
        entityId: created.id,
        diff: { kind: created.kind, mimeType: created.mimeType, sizeBytes: created.sizeBytes },
      })
      return created
    })
  } catch (err) {
    // Dos `complete` simultáneos de la misma subida: gana el primero.
    if (input.uploadId && isUniqueViolation(err)) {
      const existing = await scope.db.read((tx) =>
        repo.findByUploadId(tx, input.uploadId as string),
      )
      if (existing) return toPropertyMedia(existing, deps.storage)
    }
    throw err
  }
  await enqueueProcessing(deps, row)
  scope.log.info({ mediaId: row.id, kind: row.kind, size: row.sizeBytes }, 'multimedia registrada')
  return toPropertyMedia(row, deps.storage)
}

/** `POST /media/complete`: la subida tus terminó → registra y encola. Idempotente. */
export async function completeUpload(
  deps: MediaDeps,
  uploads: MediaUploads | null,
  scope: Scope,
  uploadId: string,
): Promise<{ media: PropertyMedia; created: boolean }> {
  if (!uploads) throw errors.notConfigured('El almacenamiento de archivos')
  const existing = await scope.db.read((tx) => repo.findByUploadId(tx, uploadId))
  if (existing) return { media: toPropertyMedia(existing, deps.storage), created: false }

  const info = await uploads.info(uploadId)
  // SEC-39: solo quien la subió la registra (otro usuario del tenant: el mismo 404).
  if (!info || info.tenantId !== scope.auth.tenant.id || info.userId !== scope.auth.userId) {
    throw errors.notFound('Subida')
  }
  if (info.offset < info.size) throw errors.invalidState('La subida del archivo aún no termina')

  const mediaId = randomUUID()
  const sourceKey = await uploads.adopt(
    uploadId,
    sourceKeyOf(info.tenantId, mediaId, info.mime),
    info.mime,
  )
  const media = await registerMedia(deps, scope, {
    mediaId,
    kind: info.kind,
    mime: info.mime,
    sizeBytes: info.size,
    originalName: info.filename,
    sourceKey,
    uploadId,
  })
  return { media, created: true }
}

/**
 * Subida simple en una sola petición multipart (compatibilidad y archivos pequeños, hasta
 * 100 MB). La web usa la subida reanudable.
 */
export async function uploadSimple(
  deps: MediaDeps,
  scope: Scope,
  file: File,
  kindHint: MediaKind | null,
): Promise<MediaUploadResult> {
  const detected = detectPropertyMedia(file.name, file.type)
  if (!detected || (kindHint && kindHint !== detected.kind)) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', UNSUPPORTED_TYPE_MESSAGE)
  }
  if (file.size === 0) throw errors.validation('El archivo está vacío')
  const max = Math.min(propertyMediaMaxBytes(detected.kind), PROPERTY_SIMPLE_UPLOAD_MAX_BYTES)
  if (file.size > max) {
    throw new AppError(
      413,
      'PAYLOAD_TOO_LARGE',
      `El archivo supera ${Math.round(max / 1024 / 1024)} MB (usa la subida por partes)`,
    )
  }
  const tenantId = scope.auth.tenant.id
  const mediaId = randomUUID()
  const sourceKey = sourceKeyOf(tenantId, mediaId, detected.mime)
  await deps.storage.put(sourceKey, new Uint8Array(await file.arrayBuffer()), detected.mime)
  const media = await registerMedia(deps, scope, {
    mediaId,
    kind: detected.kind,
    mime: detected.mime,
    sizeBytes: file.size,
    originalName: file.name || null,
    sourceKey,
    uploadId: null,
  })
  return {
    url: media.url,
    key: mainKeyOf(tenantId, mediaId, detected.kind),
    size: file.size,
    mimeType: media.mimeType ?? detected.mime,
    media,
  }
}

export async function getMediaStatus(
  deps: Pick<MediaDeps, 'storage'>,
  scope: Scope,
  ids: string[],
): Promise<PropertyMedia[]> {
  const rows = await scope.db.read((tx) => repo.findByIds(tx, ids))
  return rows.map((r) => toPropertyMedia(r, deps.storage))
}

/** Reintenta el procesamiento de un archivo `failed` (si conserva el original). */
export async function retryMedia(
  deps: MediaDeps,
  scope: Scope,
  id: string,
): Promise<PropertyMedia> {
  const row = await scope.db.run(async (tx) => {
    const updated = await repo.markRetry(tx, id)
    if (!updated) {
      const current = await repo.findById(tx, id)
      if (!current) throw errors.notFound(NOT_FOUND)
      throw errors.invalidState(
        current.status === 'failed'
          ? 'Ya no se conserva el archivo original: vuelve a subirlo'
          : 'Solo se puede reintentar un archivo con error',
      )
    }
    await audit(tx, scope, {
      action: 'property_media.retried',
      entity: 'property_media',
      entityId: id,
    })
    return updated
  })
  await enqueueProcessing(deps, row)
  return toPropertyMedia(row, deps.storage)
}

/** Tope de una vista previa privada (WebP de 640 px: unas decenas de KB). */
const PREVIEW_MAX_BYTES = 2 * 1024 * 1024

/**
 * Vista previa PRIVADA de un archivo no aprobado: la miniatura en cuarentena
 * (`<tenant>/quarantine/<id>/preview.webp`), que ni Caddy ni `/media` sirven. Solo el propio
 * tenant (RLS) con `properties:read`; otro tenant o un archivo sin vista previa → 404.
 */
export async function mediaPreview(
  deps: Pick<MediaDeps, 'storage'>,
  scope: Scope,
  id: string,
): Promise<Uint8Array> {
  const row = await scope.db.read((tx) => repo.findById(tx, id))
  if (!row?.thumbKey?.startsWith(`${row.tenantId}/quarantine/`)) throw errors.notFound(NOT_FOUND)
  const bytes = await deps.storage.readHead(row.thumbKey, PREVIEW_MAX_BYTES)
  if (!bytes) throw errors.notFound(NOT_FOUND)
  return bytes
}

/** Descarta un archivo que ninguna propiedad usa (p. ej. quitado antes de guardar). */
export async function discardMedia(deps: MediaDeps, scope: Scope, id: string): Promise<Deleted> {
  const keys = await scope.db.run(async (tx) => {
    const row = await repo.findById(tx, id)
    if (!row) throw errors.notFound(NOT_FOUND)
    if (await repo.isReferenced(tx, row.tenantId, row.url)) {
      throw errors.conflict('El archivo está en uso en una propiedad: quítalo de ella primero')
    }
    await repo.remove(tx, id)
    await audit(tx, scope, {
      action: 'property_media.deleted',
      entity: 'property_media',
      entityId: id,
      diff: { kind: row.kind, url: row.url },
    })
    return keysOf(row)
  })
  await deleteKeys(deps, keys)
  return { id, deleted: true }
}

/** Metadatos de un conjunto de URLs (lista/detalle de propiedades). */
export async function mediaByUrl(
  tx: Tx,
  storage: Pick<StorageService, 'urlFor'>,
  tenantId: string,
  urls: string[],
): Promise<Map<string, PropertyMedia>> {
  const rows = await repo.findByUrls(tx, tenantId, urls)
  return new Map(rows.map((r) => [r.url, toPropertyMedia(r, storage)]))
}

/**
 * Al borrar una propiedad: quita los registros de las URLs que ya nadie usa y devuelve TODAS
 * sus claves de storage (versiones, miniaturas, original) para borrarlas tras confirmar.
 */
export async function releaseUrls(tx: Tx, tenantId: string, urls: string[]): Promise<string[]> {
  const rows = await repo.findByUrls(tx, tenantId, urls)
  await repo.removeMany(
    tx,
    rows.map((r) => r.id),
  )
  return rows.flatMap(keysOf)
}

export async function deleteKeys(
  deps: Pick<MediaDeps, 'storage' | 'logger'>,
  keys: string[],
): Promise<void> {
  // Claves con `/` final = carpetas (HLS de un video): se borra todo su contenido.
  const results = await Promise.allSettled(
    keys.map((k) =>
      k.endsWith('/') ? deps.storage.deletePrefix(k.slice(0, -1)) : deps.storage.delete(k),
    ),
  )
  const failed = results.filter((r) => r.status === 'rejected').length
  if (failed) deps.logger.warn({ failed }, 'no se pudieron borrar algunos archivos de multimedia')
}

/** Tiempo de gracia antes de borrar un archivo que ninguna propiedad usa. */
export const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000

/**
 * Mantenimiento (job diario): borra archivos huérfanos (> 24 h sin propiedad que los use) y
 * las subidas reanudables incompletas vencidas.
 */
export async function cleanupMedia(
  deps: MediaDeps,
  uploads: MediaUploads | null,
  now: Date,
): Promise<{ orphans: number; expiredUploads: number }> {
  const rows = await deps.data.withSystem((tx) =>
    repo.findOrphans(tx, new Date(now.getTime() - ORPHAN_GRACE_MS), 500),
  )
  await deleteKeys(deps, rows.flatMap(keysOf))
  await deps.data.withSystem((tx) =>
    repo.removeMany(
      tx,
      rows.map((r) => r.id),
    ),
  )
  let expiredUploads = 0
  try {
    expiredUploads = (await uploads?.cleanupExpired()) ?? 0
  } catch (err) {
    deps.logger.warn({ err }, 'no se pudieron limpiar las subidas vencidas')
  }
  return { orphans: rows.length, expiredUploads }
}
