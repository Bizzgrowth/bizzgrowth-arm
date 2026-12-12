/** Radio medio de la Tierra (m). */
const EARTH_RADIUS = 6_371_008.8

const rad = (deg: number) => (deg * Math.PI) / 180

/** Distancia en línea recta (haversine) en metros. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)))
}

/*
 * La ubicación pública (exacta o desplazada) vive en contracts para que la web dibuje en la
 * vista interna EXACTAMENTE la misma zona que verá el público.
 */
export {
  APPROXIMATE_MAX_OFFSET,
  APPROXIMATE_MIN_OFFSET,
  publicCoordinates,
} from '@inmobiliaria/contracts'
