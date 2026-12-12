import { z } from 'zod'
import { isoDateTimeSchema, phoneE164Schema, queryListSchema, uuidSchema } from './common'
import { consentVersionSchema } from './consents'
import { LOCATION_PRECISIONS, OPERATION_TYPES, PROPERTY_TYPES } from './enums'
import { galleryThumbsSchema, mediaVariantSchema, publicMediaSchema } from './property-media'
import { PUBLIC_CONTACT_CHANNELS, publicSettingsSchema } from './tenants'

/*
 * Catálogo público (sin sesión; rol `app_public`, solo columnas públicas — v1 enviaba `select *`).
 *   GET  /public/catalog/:slug                          → PublicTenant (404 si no existe o catálogo desactivado)
 *   GET  /public/catalog/:slug/properties               PublicPropertyQuery → PublicPropertyPage
 *   GET  /public/catalog/:slug/properties/:id           → PublicProperty
 *   POST /public/catalog/:slug/properties/:id/view      → 204 (P-1: suma una vista; rate limit por IP)
 *   GET  /public/portal/properties                      PortalPropertyQuery → PortalPropertyPage
 *   GET  /public/portal/map                             PortalPropertyQuery → PortalMapPoint[]
 *   GET  /public/portal/highlights                      ?tenant → PortalHighlights (inicio curado)
 *   POST /public/portal/partner-requests                PartnerRequestInput → 202 (solicitud de inmobiliaria)
 * La API también sirve `index.html` con meta/OG/JSON-LD para `/p/:slug/*` (SEO).
 * sin formularios de contacto públicos (el cliente escribe por WhatsApp o llama).
 * Solo propiedades `active` con título, precio (> 0) e imágenes.
 */

export const PUBLIC_PAGE_SIZE = 12
/**
 * página del listado del PORTAL (`/` y `/p/:slug`, paginación numerada): 24 = 1, 2, 3 o 4
 * columnas completas. La web la pide explícita y el documento de `/p/:slug` incrusta esa página.
 */
export const PORTAL_PAGE_SIZE = 24

export const PUBLIC_SORTS = ['featured', 'recent', 'price_asc', 'price_desc', 'area_desc'] as const
export type PublicSort = (typeof PUBLIC_SORTS)[number]

/** Página máxima del catálogo y del portal públicos (SEC-45): 1000 × 48 = 48 000 propiedades. */
export const PUBLIC_MAX_PAGE = 1000

export const publicPropertyQuerySchema = z.object({
  /** Título, zona, ciudad, descripción o código. */
  search: z.string().trim().max(100).optional(),
  operationType: z.enum(OPERATION_TYPES).optional(),
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  city: z.string().trim().max(120).optional(),
  zone: z.string().trim().max(120).optional(),
  stratum: z.coerce.number().int().min(1).max(6).optional(),
  bedroomsMin: z.coerce.number().int().min(0).optional(),
  bathroomsMin: z.coerce.number().min(0).optional(),
  parkingMin: z.coerce.number().int().min(0).optional(),
  /** Sobre `rentPrice` cuando se filtra por arriendo. */
  priceMin: z.coerce.number().min(0).optional(),
  priceMax: z.coerce.number().min(0).optional(),
  /** Área construida (o total si no hay construida), m². */
  areaMin: z.coerce.number().min(0).optional(),
  areaMax: z.coerce.number().min(0).optional(),
  /** Deben estar TODAS (`amenities=pool,gym`). */
  amenities: queryListSchema(z.string().max(60)).optional(),
  /** `featured` (por defecto): destacadas primero y luego recientes; `recent`: solo fecha. */
  sort: z.enum(PUBLIC_SORTS).default('featured'),
  /** SEC-45: tope de página (un OFFSET enorme obliga a la base a recorrer y descartar filas). */
  page: z.coerce.number().int().min(1).max(PUBLIC_MAX_PAGE).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(PUBLIC_PAGE_SIZE),
})
export type PublicPropertyQuery = z.infer<typeof publicPropertyQuerySchema>

export const publicTenantSchema = z.object({
  name: z.string(),
  slug: z.string(),
  logoUrl: z.string().nullable(),
  publicSettings: publicSettingsSchema,
  /** Número de contacto (E.164): WhatsApp si lo tiene; si no, teléfono. */
  contactPhone: z.string().nullable(),
  /** Canal de `contactPhone`: `whatsapp` (wa.me) o `phone` (tel:). */
  contactChannel: z.enum(PUBLIC_CONTACT_CHANNELS).nullable(),
})
export type PublicTenant = z.infer<typeof publicTenantSchema>

export const publicPropertySchema = z.object({
  id: uuidSchema,
  propertyCode: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  propertyType: z.enum(PROPERTY_TYPES),
  operationType: z.enum(OPERATION_TYPES),
  isForSale: z.boolean(),
  isForRent: z.boolean(),
  /**
   * SEC-11: `null` en los tres si la inmobiliaria oculta los precios (`show_prices = false`): la
   * API no los envía (la web muestra "Precio a consultar") y los filtros/orden por precio los
   * ignoran (sin oráculo).
   */
  price: z.number().nullable(),
  rentPrice: z.number().nullable(),
  adminFee: z.number().nullable(),
  currency: z.string(),
  city: z.string(),
  state: z.string(),
  zone: z.string().nullable(),
  /**
   * Dirección SOLO si la ubicación es exacta (la inmobiliaria la decidió pública); con
   * ubicación aproximada siempre `null` (el portal muestra barrio/zona + ciudad). Solo en la
   * ficha (el listado no la incluye).
   */
  address: z.string().nullable().default(null),
  /**
   * Con `locationPrecision = 'approximate'` la API NO entrega el punto exacto: desplaza las
   * coordenadas de forma determinista (≤ 450 m) y la web dibuja un círculo de
   * APPROXIMATE_RADIUS_METERS que siempre contiene la ubicación real.
   */
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  locationPrecision: z.enum(LOCATION_PRECISIONS),
  bedrooms: z.number().int().nullable(),
  bathrooms: z.number().nullable(),
  parkingSpots: z.number().int().nullable(),
  /** depósitos (cuarto útil); 0 = no tiene (la web no lo muestra). */
  storageRooms: z.number().int().nonnegative().default(0),
  totalArea: z.number().nullable(),
  builtArea: z.number().nullable(),
  stratum: z.number().int().nullable(),
  yearBuilt: z.number().int().nullable().default(null),
  amenities: z.array(z.string()),
  images: z.array(z.string()),
  /** Solo videos ya procesados (`ready`). */
  videos: z.array(z.string()),
  /** Póster, miniatura, dimensiones y duración de las fotos/videos procesados. */
  media: z.array(publicMediaSchema).default([]),
  isFeatured: z.boolean(),
  /**
   * «Reservada». Se ve (con su cinta) y se puede guardar, pero sin «Solicitar visita» ni
   * «Me interesa»: la API rechaza esas solicitudes (409, `details.reason = 'PROPERTY_RESERVED'`).
   */
  reserved: z.boolean().default(false),
  updatedAt: isoDateTimeSchema,
})
export type PublicProperty = z.infer<typeof publicPropertySchema>

export const publicPropertyPageSchema = z.object({
  items: z.array(
    publicPropertySchema
      .omit({ description: true, videos: true, media: true, address: true })
      .extend({
        /** Miniatura WebP de la portada (tarjetas); null si la foto no pasó por el procesamiento. */
        coverThumbUrl: z.string().nullable().default(null),
        /** Versiones por ancho de la portada (`srcset` de las tarjetas); vacío si aún no existen. */
        coverVariants: z.array(mediaVariantSchema).default([]),
        /** Fotos 2.ª–6.ª en versión liviana (solo aprobadas y procesadas) para la tarjeta. */
        galleryThumbs: galleryThumbsSchema,
      }),
  ),
  total: z.number().int().nonnegative(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  totalPages: z.number().int().nonnegative(),
  /** Valores disponibles para los filtros (de todo el catálogo, no solo de la página). */
  facets: z.object({
    cities: z.array(z.string()),
    zones: z.array(z.string()),
    strata: z.array(z.number().int()),
    amenities: z.array(z.string()),
    propertyTypes: z.array(z.enum(PROPERTY_TYPES)),
  }),
})
export type PublicPropertyPage = z.infer<typeof publicPropertyPageSchema>

// --- Portal público multi-inmobiliaria ------------------------------------------------

export const portalPropertyQuerySchema = publicPropertyQuerySchema.extend({
  /** Fija el portal a una inmobiliaria (`/p/:slug` usa el mismo listado). */
  tenant: z.string().trim().toLowerCase().min(1).max(63).optional(),
})
export type PortalPropertyQuery = z.infer<typeof portalPropertyQuerySchema>

/** Query de `GET /public/portal/highlights` (solo `?tenant`). */
export const portalHighlightsQuerySchema = portalPropertyQuerySchema.pick({ tenant: true })

/** Inmobiliaria que publica (lo mínimo para la tarjeta y el contacto). */
export const portalTenantSchema = z.object({
  name: z.string(),
  slug: z.string(),
  logoUrl: z.string().nullable(),
  contactPhone: z.string().nullable(),
  contactChannel: z.enum(PUBLIC_CONTACT_CHANNELS).nullable(),
  showPrices: z.boolean(),
  /** plantilla del mensaje del botón de WhatsApp (null = la de siempre). */
  whatsappMessage: z.string().nullable(),
})
export type PortalTenant = z.infer<typeof portalTenantSchema>

export const portalPropertyPageSchema = publicPropertyPageSchema.extend({
  items: z.array(
    publicPropertyPageSchema.shape.items.element.extend({ tenant: portalTenantSchema }),
  ),
})
export type PortalPropertyPage = z.infer<typeof portalPropertyPageSchema>
export type PortalListItem = PortalPropertyPage['items'][number]

/** Ciudad del inicio del portal: conteo y foto de portada real (un inmueble de esa ciudad). */
export const portalCitySchema = z.object({
  city: z.string(),
  count: z.number().int().nonnegative(),
  cover: z.string().nullable(),
  coverVariants: z.array(mediaVariantSchema).default([]),
})
export type PortalCity = z.infer<typeof portalCitySchema>

/** Máximo de inmuebles por sección curada del inicio. */
export const PORTAL_HIGHLIGHTS_SIZE = 8

/**
 * Inicio curado del portal (una sola petición): totales por operación, ciudades con foto y
 * conteo, destacados y recién publicados. Mismas reglas que el listado (solo publicables).
 */
export const portalHighlightsSchema = z.object({
  totals: z.object({
    all: z.number().int().nonnegative(),
    sale: z.number().int().nonnegative(),
    rent: z.number().int().nonnegative(),
  }),
  cities: z.array(portalCitySchema),
  featured: portalPropertyPageSchema.shape.items,
  recent: portalPropertyPageSchema.shape.items,
})
export type PortalHighlights = z.infer<typeof portalHighlightsSchema>

/** Máximo de puntos que devuelve el mapa del portal (agrupados en el cliente). */
export const PORTAL_MAP_LIMIT = 500

/** Punto del mapa: coordenadas PÚBLICAS (desplazadas si la ubicación es aproximada). */
export const portalMapPointSchema = z.object({
  id: uuidSchema,
  slug: z.string(),
  title: z.string(),
  operationType: z.enum(OPERATION_TYPES),
  /** null si la inmobiliaria oculta los precios. */
  price: z.number().nullable(),
  rentPrice: z.number().nullable(),
  latitude: z.number(),
  longitude: z.number(),
  approximate: z.boolean(),
})
export type PortalMapPoint = z.infer<typeof portalMapPointSchema>

/**
 * Datos incrustados en el documento de `/p/*` (`PUBLIC_PAGE_DATA_ID`): las mismas
 * respuestas que darían `GET /public/catalog/:slug`, `…/properties/:id` y el listado.
 *  - `featured`: primera página de `…/properties?sort=recent&pageSize=12` (collage del hero).
 *  - `listing`: primera página de `GET /public/portal/properties?tenant=…` sin filtros.
 */
export interface PublicPageData {
  tenant?: PublicTenant
  property?: PublicProperty
  featured?: PublicPropertyPage
  listing?: PortalPropertyPage
}

// --- Solicitud de inmobiliarias para publicar en el portal ---------------------
// NO es un registro: no pide contraseña ni crea cuenta. La plataforma revisa la solicitud,
// acuerda el servicio y crea la cuenta a mano. Tabla de PLATAFORMA (`partner_requests`).

/** Estados de la revisión: nueva, contactada, aprobada, rechazada. */
export const PARTNER_REQUEST_STATUSES = ['new', 'contacted', 'approved', 'rejected'] as const
export type PartnerRequestStatus = (typeof PARTNER_REQUEST_STATUSES)[number]

/** Cantidad aproximada de inmuebles que manejaría la inmobiliaria. */
export const PARTNER_PROPERTY_RANGES = ['1-20', '21-100', '101-500', '500+'] as const
export type PartnerPropertyRange = (typeof PARTNER_PROPERTY_RANGES)[number]

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(max).optional(),
  )

/** `POST /public/portal/partner-requests` (sin sesión; límite por IP; respuesta idéntica). */
export const partnerRequestInputSchema = z.object({
  companyName: z.string().trim().min(2, 'Escribe el nombre de la inmobiliaria').max(160),
  /** NIT con o sin dígito de verificación (opcional). */
  nit: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .trim()
      .regex(/^[0-9][0-9.\- ]{4,18}[0-9]$/, 'NIT inválido')
      .optional(),
  ),
  contactName: z.string().trim().min(2, 'Escribe tu nombre').max(120),
  contactRole: optionalText(80),
  email: z.string().trim().toLowerCase().email('Correo inválido').max(254),
  /** Indicativo + número (la web los envía juntos en E.164). */
  phone: phoneE164Schema,
  cities: z.string().trim().min(2, 'Escribe al menos una ciudad').max(200),
  propertyRange: z.enum(PARTNER_PROPERTY_RANGES, { message: 'Elige una cantidad aproximada' }),
  siteOrSocial: optionalText(200),
  message: optionalText(1500),
  /** Autorización de tratamiento de datos (Ley 1581 de 2012): obligatoria. */
  consent: z.literal(true, { message: 'Debes autorizar el tratamiento de tus datos' }),
  /** Versión del texto de autorización que vio (si falta, la vigente). */
  consentVersion: consentVersionSchema.optional(),
  /** Campo trampa (oculto): con contenido = bot, misma respuesta y nada se guarda. */
  website: z.string().max(200).optional(),
  /** Token del reto anti-bots (solo si CAPTCHA_* está configurado). */
  captchaToken: z.string().max(4096).optional(),
})
export type PartnerRequestInput = z.input<typeof partnerRequestInputSchema>

export const partnerRequestResultSchema = z.object({ received: z.literal(true) })
export type PartnerRequestResult = z.infer<typeof partnerRequestResultSchema>
