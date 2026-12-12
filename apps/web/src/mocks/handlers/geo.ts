import type { GeoArea, GeoNearbyResult, GeoPlace, NearbyPlace } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { json, v1 } from './shared-b'

/*
 * Mocks de mapas: autocompletar, reverse y lugares cercanos con datos fijos de
 * Medellín. Sin red: los proveedores reales solo los llama la API.
 */

const PLACES: GeoPlace[] = [
  {
    id: 'osm:W1001',
    name: 'Carrera 70 44',
    label: 'Carrera 70 44, Laureles, Medellín, Antioquia',
    street: 'Carrera 70',
    houseNumber: '44',
    neighbourhood: 'Laureles',
    city: 'Medellín',
    state: 'Antioquia',
    country: 'Colombia',
    countryCode: 'co',
    lat: 6.2452,
    lng: -75.5905,
  },
  {
    id: 'osm:N1002',
    name: 'Parque Lleras',
    label: 'Parque Lleras, El Poblado, Medellín, Antioquia',
    street: null,
    houseNumber: null,
    neighbourhood: 'El Poblado',
    city: 'Medellín',
    state: 'Antioquia',
    country: 'Colombia',
    countryCode: 'co',
    lat: 6.2087,
    lng: -75.5677,
  },
  {
    id: 'osm:W1003',
    name: 'Calle 10 Sur 50',
    label: 'Calle 10 Sur 50, Guayabal, Medellín, Antioquia',
    street: 'Calle 10 Sur',
    houseNumber: '50',
    neighbourhood: 'Guayabal',
    city: 'Medellín',
    state: 'Antioquia',
    country: 'Colombia',
    countryCode: 'co',
    lat: 6.2002,
    lng: -75.5822,
  },
]

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

const NEARBY: Omit<NearbyPlace, 'distanceMeters' | 'lat' | 'lng'>[] = [
  { id: 'osm:N1', name: 'Estación Estadio', category: 'transport', kind: 'Estación de metro' },
  { id: 'osm:N2', name: 'Paradero Cra. 70', category: 'transport', kind: 'Paradero de bus' },
  { id: 'osm:W3', name: 'Colegio Santa María', category: 'school', kind: 'Colegio' },
  { id: 'osm:W4', name: 'Universidad Pontificia', category: 'school', kind: 'Universidad' },
  { id: 'osm:N5', name: 'Éxito Laureles', category: 'supermarket', kind: 'Supermercado' },
  { id: 'osm:W6', name: 'Parque de Laureles', category: 'park', kind: 'Parque' },
  { id: 'osm:N7', name: 'Droguería La Rebaja', category: 'health', kind: 'Droguería' },
  { id: 'osm:W8', name: 'Clínica Las Américas', category: 'health', kind: 'Clínica' },
  { id: 'osm:W9', name: 'Unicentro', category: 'mall', kind: 'Centro comercial' },
]

export function mockNearby(lat: number, lng: number, radius = 1000): GeoNearbyResult {
  const items = NEARBY.map((p, i) => {
    const angle = (i * 137.5 * Math.PI) / 180
    const d = 120 + i * 95
    return {
      ...p,
      lat: Number((lat + (d * Math.cos(angle)) / 111_320).toFixed(6)),
      lng: Number((lng + (d * Math.sin(angle)) / 111_320).toFixed(6)),
      distanceMeters: d,
    }
  })
  return { center: { lat, lng }, radius, items, available: true, source: 'cache' }
}

/** Municipios conocidos por los mocks: la búsqueda se restringe al de la ciudad pedida. */
const AREAS: Record<string, GeoArea> = {
  medellin: {
    name: 'Medellín',
    state: 'Antioquia',
    lat: 6.2697,
    lng: -75.6026,
    bbox: [-75.7294, 6.1533, -75.4636, 6.3864],
  },
  cajica: {
    name: 'Chía',
    state: 'Cundinamarca',
    lat: 4.91728,
    lng: -74.02558,
    bbox: [-74.0805, 4.8734, -73.98502, 4.99802],
  },
}

const areaOf = (city: string | null) => (city ? (AREAS[norm(city)] ?? null) : null)

export const geoHandlers: HttpHandler[] = [
  http.get(v1('/geo/search'), async ({ request }) => {
    await delay(120)
    const params = new URL(request.url).searchParams
    const q = norm(params.get('q') ?? '')
    const area = areaOf(params.get('city'))
    const words = q.split(/\s+/).filter(Boolean)
    const items = PLACES.filter((p) => words.every((w) => norm(p.label).includes(w))).filter(
      (p) => !area || norm(p.city ?? '') === norm(area.name),
    )
    return json({ items, area, available: true, source: 'provider' })
  }),
  http.get(v1('/geo/area'), async ({ request }) => {
    await delay(80)
    const area = areaOf(new URL(request.url).searchParams.get('city'))
    return json({ area, available: true, source: 'provider' })
  }),
  http.get(v1('/geo/reverse'), async ({ request }) => {
    await delay(120)
    const u = new URL(request.url).searchParams
    const lat = Number(u.get('lat'))
    const lng = Number(u.get('lng'))
    const place = PLACES[0] ? { ...PLACES[0], lat, lng } : null
    return json({ place, available: true, source: 'provider' })
  }),
  http.get(v1('/geo/nearby'), async ({ request }) => {
    await delay(200)
    const u = new URL(request.url).searchParams
    return json(
      mockNearby(Number(u.get('lat')), Number(u.get('lng')), Number(u.get('radius') ?? 1000)),
    )
  }),
  http.get(`${API_BASE}/public/catalog/:slug/properties/:id/nearby`, async () => {
    await delay(200)
    return json(mockNearby(6.2087, -75.5677))
  }),
]
