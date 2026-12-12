import { z } from 'zod'
import { isoDateTimeSchema, paginationQuerySchema, uuidSchema } from './common'
import { OPERATION_TYPES, PROPERTY_STATUSES, PROPERTY_TYPES } from './enums'
import { MEDIA_KINDS } from './media-types'

/*
 * Moderación de contenido (regla vigente):
 * TODO SE PUBLICA AL INSTANTE y el filtro solo AVISA (post-moderación). Nada espera una
 * aprobación previa: ni las inmobiliarias nuevas ni lo que marquen las reglas o la IA.
 *  1. Texto (título, descripción, amenidades) y cifras: términos obscenos/sexuales → 422 al
 *     guardar (`block`, el formulario dice qué campo); incoherencias (precio absurdo, áreas
 *     imposibles, tipo contradictorio) y la segunda opinión de la IA → ALERTA (`warning`) que la
 *     inmobiliaria ve en su ficha/tarjeta con qué hacer y que se limpia sola al corregir el dato;
 *     `info` = consejo de forma.
 *  2. Fotos y videos: clasificador local de contenido adulto (servicio `media`, sin terceros).
 *     Única excepción automática (si detecta algo en las imágenes,
 *     se cancela la publicación): confianza ALTA → esa foto/video se oculta (`rejected`,
 *     `blocksPublication`) y la PROPIEDAD que la tenga NO SE PUBLICA (`blocked`) hasta que la
 *     inmobiliaria la quite o la reemplace; entonces se publica sola, sin aprobación humana.
 *     Confianza media → visible con alerta.
 *  3. Plataforma: lista de alertas sin revisar en `/plataforma/moderacion` (sin acción
 *     obligatoria); el superadmin las marca revisadas u OCULTA a mano una propiedad o un archivo
 *     (acción explícita, auditada, con motivo que ve la inmobiliaria) y puede volver a mostrarlo.
 *
 *   GET  /platform/moderation/alerts/count            → ModerationAlertCount (contador del menú)
 *   GET  /platform/moderation/properties              ModerationPropertyQuery → Paginated<ModerationPropertySummary>
 *   GET  /platform/moderation/properties/:id          → ModerationPropertyDetail
 *   POST /platform/moderation/properties/:id/decision ModerationDecisionInput → ModerationPropertyDetail
 *   GET  /platform/moderation/media                   ModerationMediaQuery → Paginated<ModerationMediaItem>
 *   POST /platform/moderation/media/:id/decision      ModerationDecisionInput → ModerationMediaItem
 *   GET  /platform/moderation/media/:id/preview       → image/webp (vista previa privada)
 *   GET  /v1/properties/media/:id/preview             → image/webp (la inmobiliaria ve su archivo oculto)
 */

/**
 * Estado de una foto o video (`property_media.moderation_status`): `pending` = aún sin
 * analizar; `approved` = publicable (puede llevar alerta); `rejected` = OCULTA (contenido adulto
 * de alta confianza, u ocultada a mano por la plataforma): sin versiones públicas.
 */
export const MEDIA_MODERATION_STATUSES = ['pending', 'approved', 'rejected'] as const
export const mediaModerationStatusSchema = z.enum(MEDIA_MODERATION_STATUSES)
export type MediaModerationStatus = z.infer<typeof mediaModerationStatusSchema>

/**
 * Estado de una propiedad (`properties.moderation_status`): `approved` = publicada (lo normal,
 * siempre al crearla); `hidden` = OCULTADA A MANO por la plataforma, con motivo; `blocked`
 * = NO SE PUBLICA porque tiene una foto/video con contenido adulto de alta confianza: lo mantiene
 * la base (triggers de 0294) y vuelve sola a `approved` al quitar o reemplazar ese archivo.
 */
export const PROPERTY_MODERATION_STATUSES = ['approved', 'hidden', 'blocked'] as const
export const propertyModerationStatusSchema = z.enum(PROPERTY_MODERATION_STATUSES)
export type PropertyModerationStatus = z.infer<typeof propertyModerationStatusSchema>

/**
 * Alerta para la plataforma (`alert_status` de propiedades y multimedia): `open` = sin revisar,
 * `reviewed` = el superadmin la revisó. Sin alerta: null.
 */
export const MODERATION_ALERT_STATUSES = ['open', 'reviewed'] as const
export type ModerationAlertStatus = (typeof MODERATION_ALERT_STATUSES)[number]

/** `block` = no se guarda (422); `warning` = alerta (se publica igual); `info` = consejo. */
export const MODERATION_SEVERITIES = ['block', 'warning', 'info'] as const
export type ModerationSeverity = (typeof MODERATION_SEVERITIES)[number]

/** Hallazgo de la revisión automática de texto (reglas o IA). */
export const moderationFlagSchema = z.object({
  code: z.string(),
  severity: z.enum(MODERATION_SEVERITIES),
  /** Campo afectado (`title`, `description`, `amenities`, `price`…) o null si es general. */
  field: z.string().nullable(),
  /** Motivo en lenguaje simple + qué hacer («El precio de venta parece muy bajo (450). Si es un error, corrígelo.»). */
  message: z.string(),
  source: z.enum(['rules', 'ai']),
})
export type ModerationFlag = z.infer<typeof moderationFlagSchema>

/** Lo que la inmobiliaria ve de la moderación de una foto/video. */
export const mediaModerationSchema = z.object({
  status: mediaModerationStatusSchema,
  /**
   * Aviso en español: por qué se ocultó (`rejected`) o por qué tiene alerta aunque sigue
   * publicada (`approved` con confianza media). null = sin aviso.
   */
  reason: z.string().nullable(),
  /** Vista previa privada (solo si está oculta: el archivo público no existe). */
  previewUrl: z.string().nullable(),
  /**
   * contenido adulto de ALTA confianza (filtro automático): la propiedad que lo use no se
   * publica hasta quitarlo o reemplazarlo. Una ocultación manual de la plataforma no bloquea.
   */
  blocksPublication: z.boolean(),
})
export type MediaModeration = z.infer<typeof mediaModerationSchema>

/** foto/video que impide publicar la propiedad (para señalarlo en la tarjeta y la ficha). */
export const blockedMediaRefSchema = z.object({
  id: uuidSchema,
  kind: z.enum(MEDIA_KINDS),
  /** Vista previa PRIVADA (ruta de la API con sesión; null si no se pudo generar). */
  previewUrl: z.string().nullable(),
})
export type BlockedMediaRef = z.infer<typeof blockedMediaRefSchema>

/** Lo que la inmobiliaria ve de la moderación de una propiedad. */
export const propertyModerationSchema = z.object({
  status: propertyModerationStatusSchema,
  /** Motivo de la ocultación manual de la plataforma (o null). */
  reason: z.string().nullable(),
  /** Hallazgos automáticos vigentes: `warning` = alerta, `info` = consejo. */
  flags: z.array(moderationFlagSchema),
  moderatedAt: isoDateTimeSchema.nullable(),
  /**
   * fotos/videos con contenido adulto que impiden publicarla (vacío salvo `blocked`; en la
   * consola de la plataforma siempre vacío: ella ve la galería completa).
   */
  blockedMedia: z.array(blockedMediaRefSchema),
})
export type PropertyModeration = z.infer<typeof propertyModerationSchema>

// --- Consola de plataforma -----------------------------------------------------------------

export const moderationTenantRefSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
})
export type ModerationTenantRef = z.infer<typeof moderationTenantRefSchema>

const searchSchema = z.string().trim().min(1).max(120).optional()

/**
 * Vistas de la consola: alertas sin revisar (por defecto), revisadas u ocultas (`hidden`: en
 * propiedades, también las que no se publican por una foto para adultos).
 */
export const MODERATION_VIEWS = ['open', 'reviewed', 'hidden'] as const
export const moderationViewSchema = z.enum(MODERATION_VIEWS)
export type ModerationView = z.infer<typeof moderationViewSchema>

export const moderationPropertyQuerySchema = paginationQuerySchema.extend({
  view: moderationViewSchema.default('open'),
  tenantId: uuidSchema.optional(),
  /** Busca en título, código y ciudad. */
  q: searchSchema,
})
export type ModerationPropertyQuery = z.infer<typeof moderationPropertyQuerySchema>

export const moderationMediaQuerySchema = paginationQuerySchema.extend({
  view: moderationViewSchema.default('open'),
  tenantId: uuidSchema.optional(),
})
export type ModerationMediaQuery = z.infer<typeof moderationMediaQuerySchema>

/** Foto/video tal como lo revisa la plataforma. */
export const moderationMediaItemSchema = z.object({
  id: uuidSchema,
  tenant: moderationTenantRefSchema,
  kind: z.enum(MEDIA_KINDS),
  status: mediaModerationStatusSchema,
  alertStatus: z.enum(MODERATION_ALERT_STATUSES).nullable(),
  /** Probabilidad de contenido adulto del clasificador (0–1; máximo de los cuadros en video). */
  score: z.number().min(0).max(1).nullable(),
  reason: z.string().nullable(),
  /**
   * Imagen para la plataforma: la vista previa privada si está oculta, la miniatura pública si
   * sigue publicada (null si no hay).
   */
  previewUrl: z.string().nullable(),
  /** URL pública de la versión principal (solo se sirve si está publicada). */
  url: z.string(),
  originalName: z.string().nullable(),
  /** ¿Se conserva el original? (una foto oculta se puede volver a mostrar). */
  restorable: z.boolean(),
  /** contenido adulto de alta confianza: sus propiedades no se publican mientras lo usen. */
  blocksPublication: z.boolean(),
  /** Propiedades del tenant que la usan. */
  properties: z.array(z.object({ id: uuidSchema, title: z.string() })),
  createdAt: isoDateTimeSchema,
  moderatedAt: isoDateTimeSchema.nullable(),
})
export type ModerationMediaItem = z.infer<typeof moderationMediaItemSchema>

export const moderationPropertySummarySchema = z.object({
  id: uuidSchema,
  tenant: moderationTenantRefSchema,
  propertyCode: z.string().nullable(),
  title: z.string(),
  propertyType: z.enum(PROPERTY_TYPES),
  operationType: z.enum(OPERATION_TYPES),
  price: z.number(),
  rentPrice: z.number().nullable(),
  currency: z.string(),
  city: z.string(),
  status: z.enum(PROPERTY_STATUSES),
  moderation: propertyModerationSchema,
  alertStatus: z.enum(MODERATION_ALERT_STATUSES).nullable(),
  /** Portada para la plataforma (vista previa privada si la foto está oculta). */
  coverUrl: z.string().nullable(),
  /** Fotos/videos de la propiedad con alerta sin revisar. */
  mediaAlerts: z.number().int().nonnegative(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type ModerationPropertySummary = z.infer<typeof moderationPropertySummarySchema>

export const moderationPropertyDetailSchema = moderationPropertySummarySchema.extend({
  description: z.string().nullable(),
  amenities: z.array(z.string()),
  zone: z.string().nullable(),
  bedrooms: z.number().int().nullable(),
  bathrooms: z.number().nullable(),
  parkingSpots: z.number().int().nullable(),
  totalArea: z.number().nullable(),
  builtArea: z.number().nullable(),
  yearBuilt: z.number().int().nullable(),
  stratum: z.number().int().nullable(),
  /** Fotos y videos en orden (los subidos con su moderación; URLs heredadas sin fila: `media: null`). */
  gallery: z.array(
    z.object({
      url: z.string(),
      kind: z.enum(MEDIA_KINDS),
      previewUrl: z.string().nullable(),
      media: moderationMediaItemSchema.omit({ tenant: true, properties: true }).nullable(),
    }),
  ),
})
export type ModerationPropertyDetail = z.infer<typeof moderationPropertyDetailSchema>

/**
 * Acción de la plataforma: `reviewed` (marcar las alertas como revisadas), `hide` (ocultar del
 * portal y del asistente, con motivo que verá la inmobiliaria) o `unhide` (volver a mostrar).
 */
export const MODERATION_DECISIONS = ['reviewed', 'hide', 'unhide'] as const
export type ModerationDecision = (typeof MODERATION_DECISIONS)[number]
export const moderationDecisionSchema = z
  .object({
    decision: z.enum(MODERATION_DECISIONS),
    reason: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().trim().min(5, 'Mínimo 5 caracteres').max(500, 'Máximo 500 caracteres').optional(),
    ),
  })
  .refine((v) => v.decision !== 'hide' || v.reason !== undefined, {
    message: 'Escribe el motivo (lo verá la inmobiliaria)',
    path: ['reason'],
  })
export type ModerationDecisionInput = z.infer<typeof moderationDecisionSchema>

/** Alertas sin revisar (contador barato del menú de la consola). */
export const moderationAlertCountSchema = z.object({
  /** Propiedades + fotos y videos. */
  total: z.number().int().nonnegative(),
  properties: z.number().int().nonnegative(),
  media: z.number().int().nonnegative(),
})
export type ModerationAlertCount = z.infer<typeof moderationAlertCountSchema>

/**
 * Conteos del resumen de la consola. Nombres originales (los lee el menú lateral): ahora cuentan
 * ALERTAS SIN REVISAR (`pendingProperties` = propiedades, `mediaInReview` = fotos y videos);
 * nada está retenido.
 */
export const moderationOverviewSchema = z.object({
  pendingProperties: z.number().int().nonnegative(),
  mediaInReview: z.number().int().nonnegative(),
})
export type ModerationOverview = z.infer<typeof moderationOverviewSchema>
