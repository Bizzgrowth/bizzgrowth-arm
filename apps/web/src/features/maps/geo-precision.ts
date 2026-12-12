import type { GeoArea, GeoPlace } from '@inmobiliaria/contracts'

/*
 * Precisión de lo que devolvió el buscador: las direcciones colombianas se ubican por el
 * cruce de vías (aproximado) y, si no se encuentran, en el centro del municipio. La interfaz lo
 * dice siempre y pide arrastrar el pin hasta el edificio.
 */

/** Centro de Colombia (sin municipio conocido): vista del país, nunca una ciudad inventada. */
export const COLOMBIA_CENTER: readonly [number, number] = [4.5709, -74.2973]
export const COLOMBIA_ZOOM = 5

/** El centro del municipio como resultado elegible ("Ubicar el centro de Chía"). */
export function areaPlace(area: GeoArea): GeoPlace {
  return {
    id: `area:${area.name}:${area.state ?? ''}`,
    name: `Centro de ${area.name}`,
    label: [`Centro de ${area.name}`, area.state].filter(Boolean).join(', '),
    street: null,
    houseNumber: null,
    neighbourhood: null,
    city: area.name,
    state: area.state,
    country: 'Colombia',
    countryCode: 'co',
    lat: area.lat,
    lng: area.lng,
    precision: 'ciudad',
    cross: null,
  }
}

/** Etiqueta corta para la lista de sugerencias. */
export function precisionBadge(place: GeoPlace): string | null {
  if (place.precision === 'cruce') return 'Cruce aproximado'
  if (place.precision === 'via') return 'Solo la vía'
  if (place.precision === 'ciudad') return 'Centro del municipio'
  return null
}

/** Aviso bajo el mapa tras elegir un resultado aproximado (null si es un lugar exacto). */
export function precisionNotice(place: GeoPlace): string | null {
  const city = place.city ?? 'el municipio'
  if (place.precision === 'cruce') {
    const cross = place.cross ? ` con ${place.cross}` : ''
    return `Ubicamos el cruce aproximado de ${place.street ?? 'la vía'}${cross} en ${city}: arrastra el pin hasta el edificio exacto.`
  }
  if (place.precision === 'via') {
    const cross = place.cross ? `, pero no su cruce con la ${place.cross}` : ''
    return `Encontramos la ${place.street ?? 'vía'} en ${city}${cross}: arrastra el pin hasta el edificio.`
  }
  if (place.precision === 'ciudad') {
    return `No encontramos esa dirección exacta en ${city}; ubicamos el centro de ${city}: arrastra el pin hasta el edificio.`
  }
  return null
}
