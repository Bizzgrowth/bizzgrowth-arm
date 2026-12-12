import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import { MEDIA_KINDS, PROPERTY_MEDIA_STATUSES } from './media-types'
import { mediaModerationSchema } from './moderation'

/*
 * Multimedia de propiedades (fotos y videos) con procesamiento en segundo plano.
 *
 *   POST   /v1/properties/media/uploads            tus 1.0 (creation): Upload-Length + Upload-Metadata
 *                                                  `filename`, `filetype`, `kind` → 201 Location
 *   HEAD   /v1/properties/media/uploads/:uploadId  tus: Upload-Offset (reanudar)
 *   PATCH  /v1/properties/media/uploads/:uploadId  tus: parte (application/offset+octet-stream)
 *   DELETE /v1/properties/media/uploads/:uploadId  tus termination (cancelar)
 *   POST   /v1/properties/media/complete           MediaCompleteInput → 201 PropertyMedia
 *   POST   /v1/properties/media                    multipart `file` (+ `kind`) → 201 MediaUploadResult
 *   GET    /v1/properties/media?ids=a,b            → PropertyMedia[] (estado del procesamiento)
 *   POST   /v1/properties/media/:id/retry          → PropertyMedia (solo `failed`)
 *   DELETE /v1/properties/media/:id                → Deleted (solo si ninguna propiedad la usa)
 * Todas: `properties:write` salvo el GET (cualquier rol del tenant).
 *
 * La URL principal (`url`) es la que se guarda en `images[]`/`videos[]` de la propiedad: existe
 * cuando `status = ready` (WebP optimizado para fotos; MP4 H.264 ≤ 1080p para videos).
 */

/**
 * Una versión WebP por ancho (para `srcset`). Fotos: de la foto (la mayor puede ser la
 * principal); videos: del póster. De menor a mayor ancho; nunca más grande que el original.
 */
export const mediaVariantSchema = z.object({
  url: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})
export type MediaVariant = z.infer<typeof mediaVariantSchema>

/** Fotos que pasan solas en una tarjeta de listado, portada incluida. */
export const CARD_GALLERY_MAX = 6
/** Ancho máximo de las versiones que viajan en `galleryThumbs` (tarjeta ~380 px a densidad 2,5). */
export const CARD_PHOTO_MAX_WIDTH = 960

/**
 * Foto liviana para el ciclo de fotos de las tarjetas: `url` = respaldo pequeño
 * (miniatura WebP de 640 px o la versión más chica) y `variants` = versiones ≤ 960 px para el
 * `srcset`. Nunca la foto completa: las que no pasaron por el procesamiento no se incluyen.
 */
export const cardPhotoSchema = z.object({
  url: z.string(),
  variants: z.array(mediaVariantSchema).default([]),
})
export type CardPhoto = z.infer<typeof cardPhotoSchema>

/**
 * `galleryThumbs` de los listados: las fotos 2.ª a 6.ª (la portada ya viaja en
 * `coverVariants`/`media`), en el orden de `images`. Vacío = la tarjeta no cambia de foto.
 */
export const galleryThumbsSchema = z
  .array(cardPhotoSchema)
  .max(CARD_GALLERY_MAX - 1)
  .default([])

export const mediaKindSchema = z.enum(MEDIA_KINDS)
export const propertyMediaStatusSchema = z.enum(PROPERTY_MEDIA_STATUSES)

export const propertyMediaSchema = z.object({
  id: uuidSchema,
  kind: mediaKindSchema,
  status: propertyMediaStatusSchema,
  /** URL de la versión principal (va en `images`/`videos`). */
  url: z.string(),
  /** Miniatura WebP (fotos y videos). */
  thumbUrl: z.string().nullable(),
  /** Póster WebP del video (primer cuadro representativo). */
  posterUrl: z.string().nullable(),
  /** Versión ≤ 16 MB para WhatsApp (null: no se pudo; el bot envía el enlace). */
  whatsappUrl: z.string().nullable(),
  /**
   * Versiones por ancho (320/480/640/960/1280/2560, solo menores que el original) para `srcset`.
   * Vacío mientras no existan (la web usa `url`/`thumbUrl`).
   */
  variants: z.array(mediaVariantSchema).default([]),
  /** Video adaptativo: playlist maestra HLS (fMP4, 360–1080p). null = solo el MP4 de `url`. */
  hlsUrl: z.string().nullable().default(null),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  /** Tamaño del archivo subido. */
  sizeBytes: z.number().int().nonnegative(),
  /** Tamaño de la versión principal ya procesada. */
  outputBytes: z.number().int().nonnegative().nullable(),
  mimeType: z.string(),
  originalName: z.string().nullable(),
  /** 0–100 durante el procesamiento. */
  progress: z.number().int().min(0).max(100),
  /** Motivo del fallo en español (solo `failed`). */
  error: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  processedAt: isoDateTimeSchema.nullable(),
  /**
   * Moderación: `approved` se publica; `review` solo en el panel hasta que la plataforma la
   * apruebe; `rejected` no se publica (con motivo); `pending` aún sin clasificar. Ausente en
   * respuestas antiguas (= aprobada).
   */
  moderation: mediaModerationSchema.optional(),
  /**
   * foto editada o creada con IA (copiloto por WhatsApp). En el catálogo público solo viaja
   * en `true` si la inmobiliaria activó el aviso (`public_settings.ai_edited_notice`).
   */
  aiEdited: z.boolean().optional(),
})
export type PropertyMedia = z.infer<typeof propertyMediaSchema>

/** Lo que el catálogo público ve de cada archivo (solo `ready`). */
export const publicMediaSchema = propertyMediaSchema.pick({
  kind: true,
  url: true,
  thumbUrl: true,
  posterUrl: true,
  variants: true,
  hlsUrl: true,
  width: true,
  height: true,
  durationMs: true,
  aiEdited: true,
})
export type PublicMedia = z.infer<typeof publicMediaSchema>

/** Id de la subida tus (hex de 32). */
export const uploadIdSchema = z.string().regex(/^[a-f0-9]{32}$/, 'Identificador de subida inválido')

export const mediaCompleteSchema = z.object({ uploadId: uploadIdSchema })
export type MediaCompleteInput = z.infer<typeof mediaCompleteSchema>

/** `?ids=a,b,c` (máx. 100). */
export const mediaStatusQuerySchema = z.object({
  ids: z
    .string()
    .trim()
    .min(1)
    .transform((s) => [...new Set(s.split(',').map((x) => x.trim()))].filter(Boolean))
    .pipe(z.array(uuidSchema).min(1).max(100)),
})
export type MediaStatusQuery = z.infer<typeof mediaStatusQuerySchema>

/** Respuesta de la subida simple multipart (compatibilidad) + el registro creado. */
export const mediaUploadResultSchema = z.object({
  /** URL para guardar en `images`/`videos` (relativa `/media/...` con el driver local). */
  url: z.string(),
  key: z.string(),
  size: z.number().int().nonnegative(),
  mimeType: z.string(),
  media: propertyMediaSchema.optional(),
})
export type MediaUploadResult = z.infer<typeof mediaUploadResultSchema>
