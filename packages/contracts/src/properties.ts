import { z } from 'zod'
import {
  currencySchema,
  DEFAULT_CURRENCY,
  hasSomeKey,
  isoDateTimeSchema,
  moneySchema,
  NOTHING_TO_UPDATE_CHECK,
  paginationQuerySchema,
  positiveMoneySchema,
  queryBooleanSchema,
  sortOrderSchema,
  userRefSchema,
  uuidSchema,
} from './common'
import {
  APPOINTMENT_STATUSES,
  LOCATION_PRECISIONS,
  OPERATION_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
} from './enums'
import { PROPERTY_MAX_IMAGES, PROPERTY_MAX_VIDEOS } from './media-types'
import { propertyModerationSchema } from './moderation'
import { galleryThumbsSchema, propertyMediaSchema } from './property-media'

/*
 * Inmuebles (módulo de referencia de la API).
 *   GET    /v1/properties                 PropertyListQuery → Paginated<PropertyListItem>
 *   GET    /v1/properties/:id             → PropertyDetail
 *   GET    /v1/properties/:id/stats       → PropertyStats
 *   POST   /v1/properties                 PropertyCreateInput → 201 PropertyDetail  (properties:write; 402 PLAN_LIMIT)
 *   PATCH  /v1/properties/:id             PropertyUpdateInput → PropertyDetail      (properties:write)
 *   DELETE /v1/properties/:id             → Deleted (admin; borra también sus archivos en storage)
 *   POST   /v1/properties/:id/duplicate   → 201 PropertyDetail ('Copia de …', inactiva, no destacada)
 *   POST   /v1/properties/:id/views       → PropertyViewResult (P-1: contador de vistas)
 *   GET    /v1/properties/assistant-media-limit → { max } (fotos elegibles para el asistente)
 *   /v1/properties/media/*                 subida y estado de fotos/videos (ver property-media.ts)
 *
 * `propertyCode` (`PROP-00001`) lo asigna la BD por tenant; puede enviarse uno manual `PROP-n`.
 * `operationType` es el campo heredado; `isForSale`/`isForRent` permiten venta Y arriendo.
 * Si ambos llegan en false, la API los deriva de `operationType`.
 */

export const propertyTypeSchema = z.enum(PROPERTY_TYPES, {
  message: 'Selecciona un tipo de propiedad',
})
export const operationTypeSchema = z.enum(OPERATION_TYPES, {
  message: 'Selecciona un tipo de operación',
})
export const propertyStatusSchema = z.enum(PROPERTY_STATUSES)

export const PROPERTY_TYPE_LABELS: Record<(typeof PROPERTY_TYPES)[number], string> = {
  house: 'Casa',
  apartment: 'Apartamento',
  land: 'Lote',
  commercial: 'Local comercial',
  office: 'Oficina',
  warehouse: 'Bodega',
}
export const OPERATION_TYPE_LABELS: Record<(typeof OPERATION_TYPES)[number], string> = {
  sale: 'Venta',
  rent: 'Arriendo',
}
export const PROPERTY_STATUS_LABELS: Record<(typeof PROPERTY_STATUSES)[number], string> = {
  active: 'Activa',
  reserved: 'Reservada',
  inactive: 'Inactiva',
  sold: 'Vendida',
  rented: 'Arrendada',
}

/**
 * Reservada es opcional (de Activa se pasa directo a
 * Vendida o Arrendada, como siempre) y solo se reserva lo que está publicado: a `reserved` se
 * llega desde `active`. Desde Reservada se puede volver a Activa (se cayó la reserva) o pasar a
 * cualquier otro estado. Los demás cambios siguen libres, como antes.
 */
export function canChangePropertyStatus(
  from: (typeof PROPERTY_STATUSES)[number],
  to: (typeof PROPERTY_STATUSES)[number],
): boolean {
  if (from === to) return true
  return to !== 'reserved' || from === 'active'
}

/** Amenidades conocidas (clave en BD → etiqueta). Se aceptan también claves libres. */
export const AMENITY_LABELS: Record<string, string> = {
  pool: 'Piscina',
  garden: 'Jardín',
  gym: 'Gimnasio',
  security: 'Seguridad 24/7',
  rooftop: 'Terraza',
  parking: 'Parqueadero',
  storage: 'Depósito',
  pets_allowed: 'Acepta mascotas',
  furnished: 'Amoblado',
  meeting_rooms: 'Salón comunal',
  elevator: 'Ascensor',
  balcony: 'Balcón',
  bbq: 'Zona BBQ',
  playground: 'Parque infantil',
}

const nullableNumber = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (v) => (v === '' || (typeof v === 'number' && Number.isNaN(v)) ? null : v),
    schema.nullable().optional(),
  )

const mediaUrlSchema = z.string().trim().min(1).max(2048)

/** Campos editables de un inmueble (create y, en parcial, update). */

/**
 * selección de multimedia para el asistente. Sin duplicados; el máximo ESTRUCTURAL es lo que
 * admite una propiedad (fotos + videos), el de negocio lo fija la inmobiliaria (CRM).
 */
export const PROPERTY_ASSISTANT_MEDIA_MAX = PROPERTY_MAX_IMAGES + PROPERTY_MAX_VIDEOS
const assistantMediaSchema = z
  .array(mediaUrlSchema)
  .max(PROPERTY_ASSISTANT_MEDIA_MAX)
  .refine((v) => new Set(v).size === v.length, 'Hay archivos repetidos en la selección')

/**
 * `GET /v1/properties/assistant-media-limit`: cuántos puede elegir quien publica (`max`) y
 * de a cuántos le llegan al cliente por respuesta (`perReply`, para la vista previa del panel).
 */
export const propertyAssistantMediaLimitSchema = z.object({
  max: z.number().int().min(1).max(PROPERTY_ASSISTANT_MEDIA_MAX),
  perReply: z.number().int().min(0).max(10),
})
export type PropertyAssistantMediaLimit = z.infer<typeof propertyAssistantMediaLimitSchema>

const propertyFields = {
  title: z
    .string()
    .trim()
    .min(5, 'El título debe tener al menos 5 caracteres')
    .max(200, 'Máximo 200 caracteres'),
  description: z.string().trim().max(10_000).nullable().optional(),
  propertyCode: z
    .string()
    .trim()
    .regex(/^PROP-\d{1,9}$/, 'Código inválido (PROP-00001)')
    .nullable()
    .optional(),
  propertyType: propertyTypeSchema,
  operationType: operationTypeSchema,
  isForSale: z.boolean().default(false),
  isForRent: z.boolean().default(false),
  price: moneySchema,
  rentPrice: nullableNumber(positiveMoneySchema),
  adminFee: nullableNumber(moneySchema),
  currency: currencySchema.default(DEFAULT_CURRENCY),
  stratum: nullableNumber(z.coerce.number().int().min(1, 'Estrato 1 a 6').max(6, 'Estrato 1 a 6')),
  address: z.string().trim().max(300).default(''),
  city: z.string().trim().min(2, 'La ciudad debe tener al menos 2 caracteres').max(120),
  state: z.string().trim().min(2, 'El departamento debe tener al menos 2 caracteres').max(120),
  country: z.string().trim().min(2).max(80).default('Colombia'),
  zone: z.string().trim().max(120).nullable().optional(),
  latitude: nullableNumber(z.coerce.number().min(-90).max(90)),
  longitude: nullableNumber(z.coerce.number().min(-180).max(180)),
  /** Catálogo público: `approximate` muestra un círculo de zona (privacidad del propietario). */
  locationPrecision: z.enum(LOCATION_PRECISIONS).default('approximate'),
  bedrooms: z.coerce.number().int().min(0).max(100).default(0),
  bathrooms: z.coerce
    .number()
    .min(0)
    .max(99)
    .refine((n) => Number.isInteger(n * 2), 'Baños en múltiplos de 0,5')
    .default(0),
  parkingSpots: z.coerce.number().int().min(0).max(100).default(0),
  /** cantidad de depósitos (cuarto útil; no es dinero). */
  storageRooms: z.coerce.number().int().min(0).max(100).default(0),
  totalArea: nullableNumber(z.coerce.number().positive().max(99_999_999)),
  builtArea: nullableNumber(z.coerce.number().positive().max(99_999_999)),
  yearBuilt: nullableNumber(z.coerce.number().int().min(1800).max(2100)),
  amenities: z.array(z.string().trim().min(1).max(60)).max(60).default([]),
  images: z
    .array(mediaUrlSchema)
    .max(PROPERTY_MAX_IMAGES, `Máximo ${PROPERTY_MAX_IMAGES} fotos`)
    .default([]),
  videos: z
    .array(mediaUrlSchema)
    .max(PROPERTY_MAX_VIDEOS, `Máximo ${PROPERTY_MAX_VIDEOS} videos`)
    .default([]),
  /**
   * fotos y videos (URLs de `images`/`videos`) que el asistente PUEDE enviar por WhatsApp,
   * en el orden en que los envía. Vacío = solo la portada y el enlace a la ficha. El tope lo fija
   * cada inmobiliaria en el asistente (nodo Búsqueda, `assistant_media_max`); la API lo valida.
   */
  assistantMedia: assistantMediaSchema.default([]),
  status: propertyStatusSchema.default('active'),
  isFeatured: z.boolean().default(false),
  ownerId: uuidSchema.nullable().optional(),
  contactForVisits: uuidSchema.nullable().optional(),
}

export const propertyCreateSchema = z.object(propertyFields)
export type PropertyCreateInput = z.infer<typeof propertyCreateSchema>
/** Valores del formulario antes de aplicar defaults. */
export type PropertyFormInput = z.input<typeof propertyCreateSchema>

/** PATCH: todos los campos opcionales (sin defaults: lo omitido no cambia). */
export const propertyUpdateSchema = z
  .object({
    title: propertyFields.title,
    description: propertyFields.description,
    propertyCode: propertyFields.propertyCode,
    propertyType: propertyTypeSchema,
    operationType: operationTypeSchema,
    isForSale: z.boolean(),
    isForRent: z.boolean(),
    price: moneySchema,
    rentPrice: propertyFields.rentPrice,
    adminFee: propertyFields.adminFee,
    currency: currencySchema,
    stratum: propertyFields.stratum,
    address: z.string().trim().max(300),
    city: propertyFields.city,
    state: propertyFields.state,
    country: z.string().trim().min(2).max(80),
    zone: propertyFields.zone,
    latitude: propertyFields.latitude,
    longitude: propertyFields.longitude,
    locationPrecision: z.enum(LOCATION_PRECISIONS),
    bedrooms: z.coerce.number().int().min(0).max(100),
    bathrooms: z.coerce
      .number()
      .min(0)
      .max(99)
      .refine((n) => Number.isInteger(n * 2), 'Baños en múltiplos de 0,5'),
    parkingSpots: z.coerce.number().int().min(0).max(100),
    storageRooms: z.coerce.number().int().min(0).max(100),
    totalArea: propertyFields.totalArea,
    builtArea: propertyFields.builtArea,
    yearBuilt: propertyFields.yearBuilt,
    amenities: z.array(z.string().trim().min(1).max(60)).max(60),
    images: z.array(mediaUrlSchema).max(PROPERTY_MAX_IMAGES, `Máximo ${PROPERTY_MAX_IMAGES} fotos`),
    videos: z
      .array(mediaUrlSchema)
      .max(PROPERTY_MAX_VIDEOS, `Máximo ${PROPERTY_MAX_VIDEOS} videos`),
    assistantMedia: assistantMediaSchema,
    status: propertyStatusSchema,
    isFeatured: z.boolean(),
    ownerId: uuidSchema.nullable(),
    contactForVisits: uuidSchema.nullable(),
  })
  .partial()
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type PropertyUpdateInput = z.infer<typeof propertyUpdateSchema>

export const PROPERTY_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'price',
  'title',
  'viewCount',
  'propertyCode',
] as const

/** `GET /v1/properties?…` — filtros del servidor + paginación + orden. */
export const propertyListQuerySchema = paginationQuerySchema.extend({
  propertyType: propertyTypeSchema.optional(),
  /** `sale` incluye las que tienen `isForSale`; `rent` las que tienen `isForRent`. */
  operationType: operationTypeSchema.optional(),
  status: propertyStatusSchema.optional(),
  /** Coincidencia parcial sin tildes. */
  city: z.string().trim().max(120).optional(),
  zone: z.string().trim().max(120).optional(),
  /** Rango sobre `price` (o `rentPrice` si se filtra por arriendo). */
  priceMin: z.coerce.number().min(0).optional(),
  priceMax: z.coerce.number().min(0).optional(),
  bedroomsMin: z.coerce.number().int().min(0).optional(),
  isFeatured: queryBooleanSchema.optional(),
  ownerId: uuidSchema.optional(),
  /** Texto libre: título, descripción, zona, ciudad, dirección y código. */
  search: z.string().trim().max(200).optional(),
  sort: z.enum(PROPERTY_SORT_FIELDS).default('createdAt'),
  order: sortOrderSchema.default('desc'),
})
export type PropertyListQuery = z.infer<typeof propertyListQuerySchema>

const ownerRefSchema = z.object({ id: uuidSchema, name: z.string(), phone: z.string() })

/** Inmueble completo tal como lo devuelve la API (dinero y áreas como número). */
export const propertySchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  propertyCode: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  propertyType: propertyTypeSchema,
  operationType: operationTypeSchema,
  isForSale: z.boolean(),
  isForRent: z.boolean(),
  price: z.number(),
  rentPrice: z.number().nullable(),
  adminFee: z.number().nullable(),
  currency: z.string(),
  address: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  country: z.string(),
  zone: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  locationPrecision: z.enum(LOCATION_PRECISIONS),
  bedrooms: z.number().int().nullable(),
  bathrooms: z.number().nullable(),
  parkingSpots: z.number().int().nullable(),
  /** depósitos (cuarto útil). */
  storageRooms: z.number().int().nonnegative(),
  totalArea: z.number().nullable(),
  builtArea: z.number().nullable(),
  yearBuilt: z.number().int().nullable(),
  stratum: z.number().int().nullable(),
  amenities: z.array(z.string()),
  images: z.array(z.string()),
  videos: z.array(z.string()),
  /**
   * Metadatos de procesamiento de las fotos/videos subidos con la API (estado, póster,
   * miniatura, duración…). URLs heredadas o externas no tienen entrada.
   */
  media: z.array(propertyMediaSchema).default([]),
  status: propertyStatusSchema,
  isFeatured: z.boolean(),
  /**
   * Visitas a la ficha en el portal público (P-1): una por visitante cada
   * `PUBLIC_VIEW_DEDUP_SECONDS`, sin contar bots/rastreadores ni al equipo de la inmobiliaria con
   * sesión del panel. Lo que el asistente muestra por WhatsApp NO suma aquí (ver
   * `assistantShownCount` en la lista y `distinctLeads` en las estadísticas).
   */
  viewCount: z.number().int().nonnegative(),
  lastViewedAt: isoDateTimeSchema.nullable(),
  ownerId: uuidSchema.nullable(),
  contactForVisits: uuidSchema.nullable(),
  createdBy: uuidSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  /**
   * Moderación: `pending` = en revisión de la plataforma (no sale en el portal, el catálogo
   * ni el asistente); `rejected` = rechazada con motivo. Ausente = aprobada.
   */
  moderation: propertyModerationSchema.optional(),
})
export type Property = z.infer<typeof propertySchema>

/**
 * Elemento de la lista: sin `description` (más liviano) + nombre del propietario y las fotos
 * 2.ª–6.ª en versión liviana para el ciclo de la tarjeta (solo fotos aprobadas).
 */
export const propertyListItemSchema = propertySchema.omit({ description: true }).extend({
  owner: ownerRefSchema.nullable(),
  galleryThumbs: galleryThumbsSchema,
  /**
   * Clientes (leads) a los que el asistente de WhatsApp MOSTRÓ este inmueble (filas de
   * `lead_property_views` con origen `whatsapp_bot`, una por lead). Va aparte de `viewCount`
   * (= visitas a la ficha en el portal público): antes el asistente sumaba en el mismo contador y
   * el aviso de Propiedades mezclaba ambas cosas. Si se borra el lead (p. ej. una prueba), deja de
   * contar.
   */
  assistantShownCount: z.number().int().nonnegative(),
})
export type PropertyListItem = z.infer<typeof propertyListItemSchema>

/** Detalle: propietario y asesor de visitas resueltos. */
export const propertyDetailSchema = propertySchema.extend({
  owner: ownerRefSchema.nullable(),
  contactForVisitsUser: userRefSchema.nullable(),
  /** lo que el asistente puede enviar por WhatsApp, en orden (subconjunto de images/videos). */
  assistantMedia: z.array(z.string()),
})
export type PropertyDetail = z.infer<typeof propertyDetailSchema>

/** `GET /v1/properties/:id/stats`. */
export const propertyStatsSchema = z.object({
  propertyId: uuidSchema,
  viewCount: z.number().int().nonnegative(),
  lastViewedAt: isoDateTimeSchema.nullable(),
  /** Leads distintos que la vieron (lead_property_views). */
  distinctLeads: z.number().int().nonnegative(),
  appointments: z.object({
    total: z.number().int().nonnegative(),
    upcoming: z.number().int().nonnegative(),
    byStatus: z.record(z.enum(APPOINTMENT_STATUSES), z.number().int().nonnegative()),
  }),
  openEscalations: z.number().int().nonnegative(),
})
export type PropertyStats = z.infer<typeof propertyStatsSchema>

export const propertyViewResultSchema = z.object({
  id: uuidSchema,
  viewCount: z.number().int().nonnegative(),
  lastViewedAt: isoDateTimeSchema,
})
export type PropertyViewResult = z.infer<typeof propertyViewResultSchema>
