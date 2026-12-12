import type { MediaVariant, PropertyMedia, PublicMedia } from '@inmobiliaria/contracts'
import type { StoredMediaVariant } from '../../db/schema'
import type { StorageService } from '../../integrations/storage'
import { mediaModerationOf } from '../moderation/service'
import type { MediaRow } from './repo'

type UrlFor = Pick<StorageService, 'urlFor'>

/** Versiones guardadas → contrato (URL pública con el driver actual), de menor a mayor. */
export function toVariants(variants: StoredMediaVariant[] | null, storage: UrlFor): MediaVariant[] {
  return (variants ?? [])
    .filter((v) => v.width > 0 && v.height > 0)
    .sort((a, b) => a.width - b.width)
    .map((v) => ({ url: storage.urlFor(v.key), width: v.width, height: v.height }))
}

/**
 * Fila → contrato (URLs públicas derivadas de las claves con el driver actual). Lo que no está
 * aprobado no tiene versiones públicas: solo `moderation.previewUrl` (privada, con sesión).
 */
export function toPropertyMedia(r: MediaRow, storage: UrlFor): PropertyMedia {
  const approved = r.moderationStatus === 'approved'
  const url = (key: string | null) => (key && approved ? storage.urlFor(key) : null)
  return {
    id: r.id,
    kind: r.kind === 'video' ? 'video' : 'image',
    status: r.status === 'ready' ? 'ready' : r.status === 'failed' ? 'failed' : 'processing',
    url: r.url,
    thumbUrl: url(r.thumbKey),
    posterUrl: url(r.posterKey),
    whatsappUrl: url(r.whatsappKey),
    variants: approved ? toVariants(r.variants, storage) : [],
    hlsUrl: url(r.hlsKey),
    width: r.width,
    height: r.height,
    durationMs: r.durationMs,
    sizeBytes: r.sizeBytes,
    outputBytes: r.outputBytes,
    mimeType: r.mimeType,
    originalName: r.originalName,
    progress: r.progress,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
    processedAt: r.processedAt?.toISOString() ?? null,
    moderation: mediaModerationOf(r),
    // editada o creada con IA por el copiloto.
    ...(r.aiEdited ? { aiEdited: true } : {}),
  }
}

/** Lo publicable (catálogo público). */
export function toPublicMedia(m: PropertyMedia): PublicMedia {
  return {
    kind: m.kind,
    url: m.url,
    thumbUrl: m.thumbUrl,
    posterUrl: m.posterUrl,
    variants: m.variants,
    hlsUrl: m.hlsUrl,
    width: m.width,
    height: m.height,
    durationMs: m.durationMs,
  }
}

/**
 * Claves de storage PROPIAS de un registro (versiones, miniaturas y original): solo las del
 * tenant (`<tenant>/…`) o subidas tus en S3 (`tus/…`). Nunca archivos compartidos del seed.
 * La carpeta del HLS va con `/` final (se borra entera con `deletePrefix`).
 */
export function keysOf(r: MediaRow): string[] {
  const hlsDir = r.hlsKey ? `${r.hlsKey.slice(0, r.hlsKey.lastIndexOf('/'))}/` : null
  return [
    ...new Set([
      r.storageKey,
      r.sourceKey,
      r.thumbKey,
      r.posterKey,
      r.whatsappKey,
      ...(r.variants ?? []).map((v) => v.key),
      hlsDir,
    ]),
  ].filter(
    (k): k is string =>
      typeof k === 'string' &&
      k !== '/' &&
      (k.startsWith(`${r.tenantId}/`) || k.startsWith('tus/')),
  )
}
