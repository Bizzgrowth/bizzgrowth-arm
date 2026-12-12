import type { LocationPrecision } from './enums'

/*
 * Ubicación PÚBLICA de un inmueble (SEC-10). Sin Zod: lo usan la API (catálogo, SEO, mapa,
 * lugares cercanos) y la web (zona del mapa del panel y de la ficha) — `@inmobiliaria/contracts/geo-public`.
 *
 * Con ubicación aproximada se publica el CENTRO de una celda fija de ~445 m × ~445 m (rejilla de
 * 0,004° de latitud; en longitud el mismo ancho en metros según la latitud). El resultado depende
 * SOLO de la celda en la que cae el punto: no hay desplazamiento que restar (la versión anterior
 * derivaba un desplazamiento del id, que es público, y se podía deshacer hasta ±55 m), promediar
 * o comparar respuestas no da información (siempre es el mismo punto) y el inmueble queda en
 * cualquier lugar de la celda: a ≤ ~315 m del centro, siempre dentro del círculo de
 * APPROXIMATE_RADIUS_METERS que dibuja la web.
 */

/** Radio (m) del círculo de "ubicación aproximada". Cubre toda la celda (≤ ~315 m del centro). */
export const APPROXIMATE_RADIUS_METERS = 500

/** Alto de la celda de la ubicación aproximada (grados de latitud; ≈ 445 m). */
export const APPROXIMATE_CELL_DEGREES = 0.004

/**
 * Desplazamiento mínimo y máximo (m) del esquema ANTERIOR (desplazamiento derivado del id).
 * @deprecated La ubicación aproximada es ahora el centro de una celda fija (SEC-10).
 */
export const APPROXIMATE_MIN_OFFSET = 0
/** @deprecated Distancia máxima al centro de la celda (≈ media diagonal), en metros. */
export const APPROXIMATE_MAX_OFFSET = 320

const toRad = (deg: number) => (deg * Math.PI) / 180
/** 4 decimales (~11 m): misma precisión que la caché de lugares cercanos de la API. */
const round4 = (n: number) => Math.round(n * 1e4) / 1e4

/** Centro de la celda de la rejilla pública que contiene el punto. */
export function approximateCell(lat: number, lng: number): { latitude: number; longitude: number } {
  const step = APPROXIMATE_CELL_DEGREES
  const row = Math.floor((Math.max(-90, Math.min(90, lat)) + 90) / step)
  const centerLat = Math.min(90, -90 + (row + 0.5) * step)
  // Mismo ancho en metros que el alto: el paso en longitud crece hacia los polos.
  const lngStep = step / Math.max(0.2, Math.cos(toRad(centerLat)))
  const normLng = (((lng + 180) % 360) + 360) % 360
  const col = Math.floor(normLng / lngStep)
  const centerLng = ((((col + 0.5) * lngStep) % 360) + 360) % 360
  return { latitude: round4(centerLat), longitude: round4(centerLng - 180) }
}

/**
 * Coordenadas que se PUBLICAN (catálogo, SEO, mapa del portal, lugares cercanos públicos).
 *  - `exact`: el punto tal cual.
 *  - `approximate`: centro de la celda fija que lo contiene (ver arriba).
 * `_seed` se conserva por compatibilidad de la firma (antes era el id del inmueble): ya no se usa.
 */
export function publicCoordinates(
  lat: number | null,
  lng: number | null,
  precision: LocationPrecision,
  _seed?: string,
): { latitude: number | null; longitude: number | null } {
  if (lat === null || lng === null) return { latitude: null, longitude: null }
  if (precision === 'exact') return { latitude: lat, longitude: lng }
  return approximateCell(lat, lng)
}
