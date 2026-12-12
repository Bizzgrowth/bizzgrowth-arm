import { APPROXIMATE_RADIUS_METERS } from '@inmobiliaria/contracts'
import pino from 'pino'
import { describe, expect, it, vi } from 'vitest'
import type { HttpFetch } from '../../../src/integrations/http'
import { createMemoryGeoCache, type GeoCache } from '../../../src/modules/geo/cache'
import { distanceMeters, publicCoordinates } from '../../../src/modules/geo/geometry'
import {
  nominatimToPlace,
  type OverpassElement,
  overpassQuery,
  overpassToNearby,
  type PhotonFeature,
  photonNearbyGroups,
  photonToElement,
  photonToPlace,
  pickAddress,
} from '../../../src/modules/geo/providers'
import {
  createGeoService,
  type GeoConfig,
  isInternalUrl,
  isPublicNominatim,
} from '../../../src/modules/geo/service'
import { Throttle, ThrottleBusyError } from '../../../src/modules/geo/throttle'

const log = pino({ level: 'silent' })

const cfg: GeoConfig = {
  enabled: true,
  searchProvider: 'photon',
  reverseProvider: 'nominatim',
  nearbyProvider: 'overpass',
  photonUrl: 'https://photon.test',
  nominatimUrl: 'https://nominatim.test',
  overpassUrl: 'https://overpass.test/api/interpreter',
  userAgent: 'BizzgrowthARM-test/1.0',
  countryCodes: ['co'],
  timeoutMs: 2000,
  overpassTimeoutMs: 2000,
  minIntervalMs: 0,
  cacheTtlMs: 60_000,
}

const photonBody: { features: PhotonFeature[] } = {
  features: [
    {
      geometry: { coordinates: [-75.5912345678, 6.2456789012] },
      properties: {
        osm_type: 'W',
        osm_id: 42,
        name: 'Carrera 70',
        street: 'Carrera 70',
        housenumber: '44-21',
        district: 'Laureles',
        city: 'Medellín',
        state: 'Antioquia',
        country: 'Colombia',
        countrycode: 'CO',
      },
    },
    {
      geometry: { coordinates: [-80.19, 25.76] },
      properties: { osm_type: 'N', osm_id: 7, name: 'Laureles Miami', countrycode: 'US' },
    },
    { geometry: {}, properties: { name: 'sin coordenadas' } },
  ],
}

const nominatimReverseBody = {
  osm_type: 'way',
  osm_id: 99,
  lat: '6.2442',
  lon: '-75.5812',
  name: '',
  display_name: 'Calle 50, La Candelaria, Medellín',
  address: {
    road: 'Calle 50',
    house_number: '46-36',
    neighbourhood: 'La Candelaria',
    city: 'Medellín',
    state: 'Antioquia',
    country: 'Colombia',
    country_code: 'co',
  },
}

const center = { lat: 6.2442, lng: -75.5812 }
const overpassBody: { elements: OverpassElement[] } = {
  elements: [
    {
      type: 'node',
      id: 1,
      lat: 6.2452,
      lon: -75.5812,
      tags: { railway: 'station', station: 'subway', name: 'Estación Parque Berrío' },
    },
    { type: 'node', id: 2, lat: 6.2443, lon: -75.5812, tags: { highway: 'bus_stop', name: 'P1' } },
    { type: 'node', id: 3, lat: 6.2444, lon: -75.5812, tags: { highway: 'bus_stop', name: 'P2' } },
    { type: 'node', id: 4, lat: 6.2445, lon: -75.5812, tags: { highway: 'bus_stop', name: 'P3' } },
    {
      type: 'way',
      id: 5,
      center: { lat: 6.247, lon: -75.58 },
      tags: { leisure: 'park', name: 'Parque de Bolívar' },
    },
    {
      type: 'way',
      id: 6,
      center: { lat: 6.2475, lon: -75.58 },
      tags: { leisure: 'park', name: 'Parque de Bolívar' },
    },
    {
      type: 'node',
      id: 7,
      lat: 6.25,
      lon: -75.58,
      tags: { amenity: 'pharmacy', name: 'Droguería X' },
    },
    { type: 'node', id: 8, lat: 6.25, lon: -75.58, tags: { amenity: 'bench', name: 'Banca' } },
    { type: 'node', id: 9, lat: 6.25, lon: -75.58, tags: { amenity: 'school' } },
  ],
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Doble de fetch que enruta por host y registra cada llamada. */
function fakeFetch(handlers: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fn: HttpFetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    calls.push({ url, init })
    const host = new URL(url).host
    const h = handlers[host]
    if (!h) throw new Error(`sin doble para ${host}`)
    return h()
  }
  return { fn, calls }
}

describe('geometry', () => {
  it('haversine: 0,001° de latitud ≈ 111 m', () => {
    expect(distanceMeters(center, { lat: center.lat + 0.001, lng: center.lng })).toBeCloseTo(
      111.2,
      0,
    )
  })

  it('exacta devuelve el punto tal cual y sin coordenadas devuelve null', () => {
    expect(publicCoordinates(6.1, -75.5, 'exact', 'id')).toEqual({
      latitude: 6.1,
      longitude: -75.5,
    })
    expect(publicCoordinates(null, -75.5, 'approximate', 'id')).toEqual({
      latitude: null,
      longitude: null,
    })
  })

  it('aproximada (SEC-10): centro de una celda fija, sin depender del id, siempre dentro del círculo', () => {
    for (let i = 0; i < 300; i++) {
      const lat = -60 + (i % 120) + i / 997
      const lng = -170 + ((i * 7) % 340) + i / 991
      const a = publicCoordinates(lat, lng, 'approximate', `prop-${i}`)
      // El id ya no influye (antes se podía restar el desplazamiento derivado de él).
      expect(publicCoordinates(lat, lng, 'approximate', 'otro-id')).toEqual(a)
      const d = distanceMeters({ lat, lng }, { lat: a.latitude ?? 0, lng: a.longitude ?? 0 })
      expect(d).toBeLessThan(APPROXIMATE_RADIUS_METERS - 150)
      // Dos puntos de la misma celda publican exactamente lo mismo: promediar no da nada.
      const near = publicCoordinates(lat + 0.0001, lng, 'approximate', 'x')
      const sameCell = Math.floor((lat + 90) / 0.004) === Math.floor((lat + 0.0001 + 90) / 0.004)
      if (sameCell) expect(near).toEqual(a)
    }
  })
})

describe('proveedores (normalización)', () => {
  it('Photon → GeoPlace con barrio, ciudad y código de país', () => {
    const p = photonToPlace(photonBody.features[0] ?? {})
    expect(p).toMatchObject({
      id: 'osm:W42',
      name: 'Carrera 70 44-21',
      street: 'Carrera 70',
      houseNumber: '44-21',
      neighbourhood: 'Laureles',
      city: 'Medellín',
      countryCode: 'co',
      lat: 6.245679,
      lng: -75.591235,
    })
    expect(p?.label).toBe('Carrera 70 44-21, Laureles, Medellín, Antioquia')
    expect(photonToPlace({ properties: { name: 'x' } })).toBeNull()
  })

  it('Photon: una calle partida en tramos sale una sola vez y llena `street`', async () => {
    const tramo = (id: number) => ({
      geometry: { coordinates: [-75.59, 6.245 + id / 1e4] },
      properties: {
        osm_type: 'W',
        osm_id: id,
        type: 'street',
        name: 'Carrera 70',
        district: 'Laureles',
        city: 'Medellín',
        countrycode: 'CO',
      },
    })
    const f = fakeFetch({ 'photon.test': () => json({ features: [tramo(1), tramo(2), tramo(3)] }) })
    const geo = createGeoService(cfg, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })
    const r = await geo.search({ q: 'carrera 70', limit: 5 })
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ street: 'Carrera 70', name: 'Carrera 70' })
  })

  it('Nominatim → GeoPlace: sin nombre usa "calle número"', () => {
    const p = nominatimToPlace(nominatimReverseBody)
    expect(p).toMatchObject({
      id: 'osm:W99',
      name: 'Calle 50 46-36',
      neighbourhood: 'La Candelaria',
      city: 'Medellín',
      lat: 6.2442,
    })
    expect(nominatimToPlace({ lat: 'x', lon: '1' })).toBeNull()
    // Reverse: la dirección gana al nombre del negocio (que puede traer varios con `;`).
    const shop = { ...nominatimReverseBody, name: 'Tienda A;Tienda B' }
    expect(nominatimToPlace(shop, true)?.name).toBe('Calle 50 46-36')
    expect(nominatimToPlace(shop)?.name).toBe('Tienda A')
  })

  it('consulta Overpass: todas las categorías con nombre y radio', () => {
    const q = overpassQuery(6.2442, -75.5812, 800)
    expect(q).toContain('[out:json]')
    expect(q).toContain('(around:800,6.244200,-75.581200)')
    for (const tag of ['railway', 'aerialway', 'amenity', 'highway', 'shop', 'leisure']) {
      expect(q).toContain(`["${tag}"~`)
    }
    expect(q).toContain('["name"]')
  })

  it('Overpass → cercanos: clasifica, deduplica, ordena y limita paraderos', () => {
    const items = overpassToNearby(overpassBody.elements, center, 4)
    const names = items.map((i) => i.name)
    expect(names).toContain('Estación Parque Berrío')
    expect(items.find((i) => i.name === 'Estación Parque Berrío')?.kind).toBe('Estación de metro')
    // Solo 2 paraderos (los más cercanos) para dejar sitio a las estaciones.
    expect(items.filter((i) => i.kind === 'Paradero de bus').map((i) => i.name)).toEqual([
      'P1',
      'P2',
    ])
    expect(items.filter((i) => i.name === 'Parque de Bolívar')).toHaveLength(1)
    expect(names).not.toContain('Banca')
    expect(items.find((i) => i.name === 'Droguería X')?.category).toBe('health')
    const d = items.map((i) => i.distanceMeters)
    expect([...d].sort((a, b) => a - b)).toEqual(d)
  })
})

describe('Throttle', () => {
  it('espacia las llamadas y rechaza si la espera supera el máximo', async () => {
    let now = 1000
    const waits: number[] = []
    const t = new Throttle(
      1000,
      2500,
      () => now,
      async (ms) => {
        waits.push(ms)
      },
    )
    await t.run(async () => 'a')
    await t.run(async () => 'b')
    await t.run(async () => 'c')
    expect(waits).toEqual([1000, 2000])
    await expect(t.run(async () => 'd')).rejects.toBeInstanceOf(ThrottleBusyError)
    now = 10_000
    await expect(t.run(async () => 'e')).resolves.toBe('e')
  })
})

describe('GeoService', () => {
  it('búsqueda: Photon con User-Agent propio, filtro de país y caché', async () => {
    const f = fakeFetch({ 'photon.test': () => json(photonBody) })
    const geo = createGeoService(cfg, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })
    const first = await geo.search({
      q: '  Carrera 70  Laureles ',
      limit: 5,
      lat: 6.24,
      lng: -75.58,
    })
    expect(first.available).toBe(true)
    expect(first.source).toBe('provider')
    expect(first.items.map((i) => i.id)).toEqual(['osm:W42'])
    const url = new URL(f.calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api')
    expect(url.searchParams.get('lat')).toBe('6.24')
    const headers = f.calls[0]?.init?.headers as Record<string, string>
    expect(headers['User-Agent']).toBe('BizzgrowthARM-test/1.0')
    // Misma consulta con otro espaciado/mayúsculas → caché.
    const second = await geo.search({
      q: 'carrera 70 laureles',
      limit: 5,
      lat: 6.241,
      lng: -75.581,
    })
    expect(second.source).toBe('cache')
    expect(f.calls).toHaveLength(1)
  })

  it('reverse: Nominatim con idioma y zoom de calle', async () => {
    const f = fakeFetch({ 'nominatim.test': () => json(nominatimReverseBody) })
    const geo = createGeoService(cfg, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })
    const r = await geo.reverse({ lat: 6.24421234, lng: -75.58119876 })
    expect(r.place?.name).toBe('Calle 50 46-36')
    const url = new URL(f.calls[0]?.url ?? '')
    expect(url.pathname).toBe('/reverse')
    expect(url.searchParams.get('accept-language')).toBe('es')
    expect(url.searchParams.get('lat')).toBe('6.2442')
    expect(url.searchParams.get('format')).toBe('jsonv2')
  })

  it('cercanos: POST a Overpass y resultado por distancia', async () => {
    const f = fakeFetch({ 'overpass.test': () => json(overpassBody) })
    const geo = createGeoService(cfg, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })
    const r = await geo.nearby({ ...center, radius: 1000 })
    expect(r.available).toBe(true)
    expect(r.center).toEqual(center)
    expect(r.items.length).toBeGreaterThan(3)
    expect(f.calls[0]?.init?.method).toBe('POST')
    expect(String(f.calls[0]?.init?.body)).toContain('data=')
  })

  it('degrada sin lanzar si el proveedor falla y no guarda el error en caché', async () => {
    let fail = true
    const f = fakeFetch({
      'overpass.test': () => (fail ? json({ error: 'busy' }, 504) : json(overpassBody)),
      'photon.test': () => {
        throw new TypeError('fetch failed')
      },
    })
    const geo = createGeoService(cfg, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })
    const down = await geo.nearby({ ...center, radius: 1000 })
    expect(down).toMatchObject({ available: false, items: [], source: 'none' })
    expect(await geo.search({ q: 'medellin', limit: 3 })).toMatchObject({ available: false })
    fail = false
    expect((await geo.nearby({ ...center, radius: 1000 })).available).toBe(true)
  })

  it('si la caché falla, sigue respondiendo desde el proveedor', async () => {
    const broken: GeoCache = {
      get: () => Promise.reject(new Error('db caída')),
      set: () => Promise.reject(new Error('db caída')),
    }
    const f = fakeFetch({ 'photon.test': () => json(photonBody) })
    const geo = createGeoService(cfg, { cache: broken, fetch: f.fn, logger: log })
    expect((await geo.search({ q: 'carrera 70', limit: 3 })).items).toHaveLength(1)
  })

  it('peticiones simultáneas iguales comparten una sola llamada', async () => {
    const f = fakeFetch({ 'photon.test': () => json(photonBody) })
    const geo = createGeoService(cfg, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })
    await Promise.all([1, 2, 3].map(() => geo.search({ q: 'carrera 70', limit: 3 })))
    expect(f.calls).toHaveLength(1)
  })

  it('desactivado: no llama a nadie', async () => {
    const fn = vi.fn<HttpFetch>()
    const geo = createGeoService(
      { ...cfg, enabled: false },
      { cache: createMemoryGeoCache(), fetch: fn, logger: log },
    )
    expect(await geo.search({ q: 'medellin', limit: 3 })).toEqual({
      items: [],
      available: false,
      source: 'none',
    })
    expect((await geo.nearby({ ...center, radius: 500 })).available).toBe(false)
    expect(fn).not.toHaveBeenCalled()
  })

  it('Nominatim público nunca se usa para autocompletar (política OSMF)', async () => {
    expect(isPublicNominatim('https://nominatim.openstreetmap.org')).toBe(true)
    expect(isPublicNominatim('https://geo.mi-empresa.co')).toBe(false)
    const f = fakeFetch({ 'photon.test': () => json(photonBody) })
    const geo = createGeoService(
      { ...cfg, searchProvider: 'nominatim', nominatimUrl: 'https://nominatim.openstreetmap.org' },
      { cache: createMemoryGeoCache(), fetch: f.fn, logger: log },
    )
    await geo.search({ q: 'carrera 70', limit: 3 })
    expect(new URL(f.calls[0]?.url ?? '').host).toBe('photon.test')
  })
})

describe('Photon propio', () => {
  const own: GeoConfig = {
    ...cfg,
    photonUrl: 'http://photon:2322',
    reverseProvider: 'photon',
    nearbyProvider: 'photon',
  }
  const feature = (props: Record<string, unknown>, lng: number, lat: number): PhotonFeature => ({
    geometry: { coordinates: [lng, lat] },
    properties: props,
  })

  it('instancia interna: nombre de servicio, localhost o IPv4 privada', () => {
    for (const u of [
      'http://photon:2322',
      'http://localhost:2322',
      'http://10.0.0.5',
      'http://172.20.1.2:2322',
      'http://192.168.1.9',
    ]) {
      expect(isInternalUrl(u)).toBe(true)
    }
    for (const u of ['https://photon.komoot.io', 'http://172.32.0.1', 'http://8.8.8.8', 'x']) {
      expect(isInternalUrl(u)).toBe(false)
    }
  })

  it('reverse: prefiere dirección (con número, luego la vía) al negocio más cercano', () => {
    const shop = feature(
      {
        osm_key: 'amenity',
        osm_value: 'bar',
        type: 'house',
        name: 'Bar A;Bar B',
        street: 'Calle 9A',
      },
      -75.567,
      6.2087,
    )
    const street = feature(
      {
        osm_key: 'highway',
        osm_value: 'residential',
        type: 'street',
        name: 'Carrera 37A',
        district: 'El Poblado',
        city: 'Medellín',
        countrycode: 'CO',
      },
      -75.5671,
      6.2086,
    )
    expect(pickAddress([shop, street])).toBe(street)
    const numbered = feature({ ...shop.properties, housenumber: '37-16' }, -75.567, 6.2087)
    expect(pickAddress([street, numbered])).toBe(numbered)
    expect(photonToPlace(street, true)?.label).toBe('Carrera 37A, El Poblado, Medellín')
    // Con `;` (varios negocios en el punto) se toma el primero; la dirección gana en reverse.
    expect(photonToPlace(shop)?.name).toBe('Bar A')
    expect(photonToPlace(shop, true)?.name).toBe('Calle 9A')
  })

  it('grupos de etiquetas: paraderos aparte y todas las categorías', () => {
    const groups = photonNearbyGroups()
    expect(groups).toContainEqual(['highway:bus_stop'])
    const flat = groups.flat()
    for (const t of ['railway:station', 'aerialway:station', 'amenity:school', 'leisure:park']) {
      expect(flat).toContain(t)
    }
    expect(groups.find((g) => g.includes('railway:station'))).not.toContain('highway:bus_stop')
  })

  it('feature → elemento: sin nombre se descarta; `extra.station` marca el metro', () => {
    expect(
      photonToElement(feature({ osm_key: 'amenity', osm_value: 'school' }, -75.5, 6.2)),
    ).toBeNull()
    expect(
      photonToElement(
        feature(
          {
            osm_type: 'N',
            osm_id: 5,
            osm_key: 'railway',
            osm_value: 'station',
            name: 'Poblado',
            extra: { station: 'subway' },
          },
          -75.577,
          6.2125,
        ),
      ),
    ).toEqual({
      type: 'node',
      id: 5,
      lat: 6.2125,
      lon: -75.577,
      tags: { railway: 'station', name: 'Poblado', station: 'subway' },
    })
  })

  it('cercanos con Photon propio: consultas en paralelo por grupo, radio y metro', async () => {
    const f = fakeFetch({
      'photon:2322': () =>
        json({
          features: [
            feature(
              {
                osm_type: 'N',
                osm_id: 1,
                osm_key: 'railway',
                osm_value: 'station',
                name: 'Parque Berrío',
                extra: { station: 'subway' },
              },
              -75.5812,
              6.2452,
            ),
            feature(
              {
                osm_type: 'W',
                osm_id: 2,
                osm_key: 'leisure',
                osm_value: 'park',
                name: 'Parque de Bolívar',
              },
              -75.58,
              6.247,
            ),
            // Fuera del radio pedido (≈ 5,5 km): se descarta.
            feature(
              {
                osm_type: 'N',
                osm_id: 3,
                osm_key: 'amenity',
                osm_value: 'pharmacy',
                name: 'Lejana',
              },
              -75.58,
              6.295,
            ),
          ],
        }),
    })
    const geo = createGeoService(
      { ...own, minIntervalMs: 60_000 },
      { cache: createMemoryGeoCache(), fetch: f.fn, logger: log },
    )
    const r = await geo.nearby({ ...center, radius: 1000 })
    expect(r.available).toBe(true)
    expect(f.calls).toHaveLength(photonNearbyGroups().length)
    const url = new URL(f.calls[0]?.url ?? '')
    expect(url.pathname).toBe('/reverse')
    expect(url.searchParams.get('radius')).toBe('1')
    expect(url.searchParams.getAll('osm_tag').length).toBeGreaterThan(0)
    expect(r.items.map((i) => i.name)).toEqual(['Parque Berrío', 'Parque de Bolívar'])
    expect(r.items[0]?.kind).toBe('Estación de metro')
    // Instancia propia: sin espaciado de 1 req/s (con 60 s de intervalo, las siguientes
    // consultas a un proveedor público responderían "ocupado").
    const searches = await Promise.all(
      ['calle 10', 'carrera 43a', 'parque lleras'].map((q) => geo.search({ q, limit: 3 })),
    )
    expect(searches.every((s) => s.available)).toBe(true)
    const rev = await geo.reverse(center)
    expect(rev.available).toBe(true)
  })

  it('conexión cortada (relevo del índice): reintenta una vez; un 5xx no se reintenta', async () => {
    let n = 0
    const f = fakeFetch({
      'photon:2322': () => {
        n++
        if (n === 1) throw new TypeError('fetch failed')
        return json(photonBody)
      },
    })
    const geo = createGeoService(own, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })
    expect((await geo.search({ q: 'carrera 70', limit: 3 })).available).toBe(true)
    expect(f.calls).toHaveLength(2)
    const g = fakeFetch({ 'photon:2322': () => json({ error: 'x' }, 500) })
    const geo2 = createGeoService(own, { cache: createMemoryGeoCache(), fetch: g.fn, logger: log })
    expect((await geo2.search({ q: 'carrera 70', limit: 3 })).available).toBe(false)
    expect(g.calls).toHaveLength(1)
  })

  it('cercanos con el Photon PÚBLICO: nunca (se usa Overpass)', async () => {
    const f = fakeFetch({ 'overpass.test': () => json(overpassBody) })
    const geo = createGeoService(
      { ...cfg, nearbyProvider: 'photon', photonUrl: 'https://photon.komoot.io' },
      { cache: createMemoryGeoCache(), fetch: f.fn, logger: log },
    )
    await geo.nearby({ ...center, radius: 1000 })
    expect(f.calls.map((c) => new URL(c.url).host)).toEqual(['overpass.test'])
  })
})

describe('caché en memoria', () => {
  it('respeta el límite (LRU) y el vencimiento', async () => {
    vi.useFakeTimers()
    try {
      const c = createMemoryGeoCache(2)
      await c.set('a', 'k', 1, 1000)
      await c.set('b', 'k', 2, 1000)
      expect(await c.get('a')).toBe(1)
      await c.set('c', 'k', 3, 1000)
      expect(await c.get('b')).toBeUndefined()
      expect(await c.get('a')).toBe(1)
      vi.advanceTimersByTime(1001)
      expect(await c.get('c')).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})
