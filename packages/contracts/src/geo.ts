import { z } from 'zod'
import { uuidSchema } from './common'
import { LOCATION_PRECISIONS } from './enums'

/*
 * Geocodificación y lugares cercanos. La API hace de proxy con caché: el navegador
 * nunca llama a los proveedores (Photon/Nominatim/Overpass por defecto, configurables).
 *   GET /v1/geo/search?q=&lat=&lng=&limit=   GeoSearchQuery  → GeoSearchResult  (sesión)
 *   GET /v1/geo/reverse?lat=&lng=            GeoReverseQuery → GeoReverseResult (sesión)
 *   GET /v1/geo/area?city=&state=            GeoAreaQuery    → GeoAreaResult    (sesión)
 *   GET /v1/geo/nearby?lat=&lng=&radius=     GeoNearbyQuery  → GeoNearbyResult  (sesión)
 *   GET /public/catalog/:slug/properties/:id/nearby?radius=  → GeoNearbyResult  (público:
 *       solo propiedades publicadas; usa las coordenadas PÚBLICAS, aproximadas si aplica)
 * Degradación: si el proveedor falla o no está configurado la respuesta es 200 con
 * `available: false` y lista vacía (el mapa sigue funcionando).
 */

export const locationPrecisionSchema = z.enum(LOCATION_PRECISIONS)

// Ubicación pública (sin Zod, también para la web): radio del círculo, celda y `publicCoordinates`.
export {
  APPROXIMATE_CELL_DEGREES,
  APPROXIMATE_MAX_OFFSET,
  APPROXIMATE_MIN_OFFSET,
  APPROXIMATE_RADIUS_METERS,
  approximateCell,
  publicCoordinates,
} from './geo-public'

export const latitudeSchema = z.coerce.number().min(-90).max(90)
export const longitudeSchema = z.coerce.number().min(-180).max(180)

/** Municipio / departamento (texto libre del formulario; vacío = sin dato). */
const placeTextSchema = z.string().trim().max(120).optional()

export const geoSearchQuerySchema = z.object({
  q: z.string().trim().min(3, 'Escribe al menos 3 caracteres').max(200),
  /** Sesgo de cercanía (p. ej. el pin actual). */
  lat: latitudeSchema.optional(),
  lng: longitudeSchema.optional(),
  /**
   * ciudad y departamento del formulario. La búsqueda se RESTRINGE a ese municipio (nunca
   * salta de ciudad). Sin ciudad se usa la de la inmobiliaria (`public_settings.city`).
   */
  city: placeTextSchema,
  state: placeTextSchema,
  limit: z.coerce.number().int().min(1).max(10).default(6),
})
export type GeoSearchQuery = z.infer<typeof geoSearchQuerySchema>

export const geoReverseQuerySchema = z.object({
  lat: latitudeSchema,
  lng: longitudeSchema,
})
export type GeoReverseQuery = z.infer<typeof geoReverseQuerySchema>

export const NEARBY_RADIUS_DEFAULT = 1000
export const NEARBY_RADIUS_MAX = 2000

export const geoNearbyQuerySchema = z.object({
  lat: latitudeSchema,
  lng: longitudeSchema,
  radius: z.coerce.number().int().min(200).max(NEARBY_RADIUS_MAX).default(NEARBY_RADIUS_DEFAULT),
})
export type GeoNearbyQuery = z.infer<typeof geoNearbyQuerySchema>

export const publicNearbyQuerySchema = geoNearbyQuerySchema.pick({ radius: true })
export const publicNearbyParamSchema = z.object({
  slug: z.string().trim().toLowerCase().min(1).max(63),
  id: uuidSchema,
})

/**
 * precisión de un resultado de dirección colombiana.
 *   cruce = esquina aproximada de la vía con la del cruce (desplazada por la placa) · via = se
 *   encontró la vía pero no el cruce · ciudad = centro del municipio (no se encontró la dirección).
 * Los lugares con nombre y los resultados normales del buscador no la traen.
 */
export const GEO_PRECISIONS = ['cruce', 'via', 'ciudad'] as const
export type GeoPrecision = (typeof GEO_PRECISIONS)[number]

/** Resultado de geocodificación (dirección o lugar). */
export const geoPlaceSchema = z.object({
  /** Identificador estable del proveedor (`osm:N123`). */
  id: z.string(),
  /** Texto principal (nombre o "calle número"). */
  name: z.string(),
  /** Línea completa legible ("Cra. 70 #44, Laureles, Medellín, Antioquia"). */
  label: z.string(),
  street: z.string().nullable(),
  houseNumber: z.string().nullable(),
  /** Barrio / sector (para "Zona o barrio"). */
  neighbourhood: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  country: z.string().nullable(),
  countryCode: z.string().nullable(),
  lat: z.number(),
  lng: z.number(),
  precision: z.enum(GEO_PRECISIONS).optional(),
  /** Vía del cruce usada ("Carrera 3A") cuando `precision` es `cruce` o `via`. */
  cross: z.string().nullable().optional(),
})
export type GeoPlace = z.infer<typeof geoPlaceSchema>

/** Municipio donde se busca: centro y caja [oeste, sur, este, norte]. */
export const geoAreaSchema = z.object({
  name: z.string(),
  state: z.string().nullable(),
  lat: z.number(),
  lng: z.number(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
})
export type GeoArea = z.infer<typeof geoAreaSchema>

/** `GET /v1/geo/area?city=&state=`: centro del municipio (sin ciudad: la de la inmobiliaria). */
export const geoAreaQuerySchema = z.object({ city: placeTextSchema, state: placeTextSchema })
export type GeoAreaQuery = z.infer<typeof geoAreaQuerySchema>

const availability = {
  /** false = proveedor caído/desactivado (se responde vacío, nunca 5xx). */
  available: z.boolean(),
  /** `cache` si salió de la caché de PostgreSQL. */
  source: z.enum(['provider', 'cache', 'none']),
}

export const geoSearchResultSchema = z.object({
  items: z.array(geoPlaceSchema),
  /** Municipio al que se restringió la búsqueda (null = todo el país). */
  area: geoAreaSchema.nullable().optional(),
  ...availability,
})
export type GeoSearchResult = z.infer<typeof geoSearchResultSchema>

export const geoReverseResultSchema = z.object({
  place: geoPlaceSchema.nullable(),
  ...availability,
})
export type GeoReverseResult = z.infer<typeof geoReverseResultSchema>

export const geoAreaResultSchema = z.object({ area: geoAreaSchema.nullable(), ...availability })
export type GeoAreaResult = z.infer<typeof geoAreaResultSchema>

export const NEARBY_CATEGORIES = [
  'transport',
  'school',
  'supermarket',
  'park',
  'health',
  'mall',
] as const
export const nearbyCategorySchema = z.enum(NEARBY_CATEGORIES)
export type NearbyCategory = (typeof NEARBY_CATEGORIES)[number]

export const NEARBY_CATEGORY_LABELS: Record<NearbyCategory, string> = {
  transport: 'Transporte',
  school: 'Educación',
  supermarket: 'Supermercados',
  park: 'Parques',
  health: 'Salud',
  mall: 'Centros comerciales',
}

/** Máximo de lugares por categoría (los más cercanos). */
export const NEARBY_PER_CATEGORY = 4

export const nearbyPlaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: nearbyCategorySchema,
  /** Subtipo legible ("Estación de metro", "Colegio", "Farmacia"…). */
  kind: z.string(),
  lat: z.number(),
  lng: z.number(),
  /** Distancia en línea recta (m) desde el centro consultado. */
  distanceMeters: z.number().int().nonnegative(),
})
export type NearbyPlace = z.infer<typeof nearbyPlaceSchema>

export const geoNearbyResultSchema = z.object({
  center: z.object({ lat: z.number(), lng: z.number() }),
  radius: z.number().int(),
  /** Ordenados por distancia; como mucho NEARBY_PER_CATEGORY por categoría. */
  items: z.array(nearbyPlaceSchema),
  ...availability,
})
export type GeoNearbyResult = z.infer<typeof geoNearbyResultSchema>
