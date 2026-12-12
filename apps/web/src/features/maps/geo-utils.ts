/*
 * Utilidades puras de mapas (sin MapLibre: entran en el chunk de la página, no en el del mapa).
 */

export interface LatLng {
  lat: number
  lng: number
}

const EARTH_RADIUS = 6_371_008.8
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

/** Distancia en línea recta (m). */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** "350 m", "1,2 km". Redondea a 10 m (las distancias son aproximadas). */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`
  return `${(meters / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} km`
}

/** Minutos caminando a ~4,8 km/h ("5 min a pie"). */
export function walkingMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / 80))
}

/** Polígono GeoJSON que aproxima un círculo de `radius` m (para la zona aproximada). */
export function circlePolygon(center: LatLng, radius: number, steps = 64) {
  const angular = radius / EARTH_RADIUS
  const lat1 = rad(center.lat)
  const lng1 = rad(center.lng)
  const ring: [number, number][] = []
  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * 2 * Math.PI
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
    )
    const lng2 =
      lng1 +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
        Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
      )
    ring.push([Number(deg(lng2).toFixed(6)), Number(deg(lat2).toFixed(6))])
  }
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'Polygon' as const, coordinates: [ring] },
  }
}

/** Enlaces "Cómo llegar" sin API de pago (abren la app o la web del proveedor). */
export function directionsLinks(to: LatLng) {
  const ll = `${to.lat.toFixed(6)},${to.lng.toFixed(6)}`
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${ll}`,
    waze: `https://waze.com/ul?ll=${ll}&navigate=yes`,
  }
}

/** Límites [[oeste, sur], [este, norte]] de una lista de puntos (null si está vacía). */
export function boundsOf(points: LatLng[]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null
  let w = Number.POSITIVE_INFINITY
  let s = Number.POSITIVE_INFINITY
  let e = Number.NEGATIVE_INFINITY
  let n = Number.NEGATIVE_INFINITY
  for (const p of points) {
    w = Math.min(w, p.lng)
    e = Math.max(e, p.lng)
    s = Math.min(s, p.lat)
    n = Math.max(n, p.lat)
  }
  return [
    [w, s],
    [e, n],
  ]
}

export const isValidLatLng = (lat: unknown, lng: unknown): lat is number =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180

/** Coordenadas redondeadas a 6 decimales (~10 cm), como las guarda la API. */
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}
