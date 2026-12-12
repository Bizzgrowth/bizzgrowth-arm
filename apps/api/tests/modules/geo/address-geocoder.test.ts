import pino from 'pino'
import { describe, expect, it } from 'vitest'
import type { HttpFetch } from '../../../src/integrations/http'
import { placaMeters } from '../../../src/modules/geo/address-geocoder'
import { createMemoryGeoCache } from '../../../src/modules/geo/cache'
import { distanceMeters } from '../../../src/modules/geo/geometry'
import type { PhotonFeature } from '../../../src/modules/geo/providers'
import { createGeoService, type GeoConfig, searchPlaces } from '../../../src/modules/geo/service'
import {
  AROUND_CORNER,
  CALLE_7,
  CARRERA_3A,
  CHIA_AREA,
  MIRADOR_PARQUE,
  MIRADOR_PARQUE_POI,
} from '../../support/geo-chia'

/*
 * geocodificación de direcciones colombianas por cruce de vías y búsqueda restringida al
 * municipio, con respuestas de Photon simuladas a partir de los datos reales de Chía.
 */

const log = pino({ level: 'silent' })

const cfg: GeoConfig = {
  enabled: true,
  searchProvider: 'photon',
  reverseProvider: 'photon',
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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Photon simulado: enruta por ruta, capa y texto buscado. */
function fakePhoton(
  opts: { down?: (u: URL) => boolean; streets?: Record<string, PhotonFeature[]> } = {},
) {
  const calls: URL[] = []
  const fn: HttpFetch = async (input) => {
    const u = new URL(String(input))
    calls.push(u)
    if (opts.down?.(u)) throw new TypeError('fetch failed')
    const q = (u.searchParams.get('q') ?? '').toLowerCase()
    const layers = u.searchParams.getAll('layer')
    let features: PhotonFeature[] = []
    if (u.pathname === '/reverse' && layers.includes('street')) features = AROUND_CORNER
    else if (layers.includes('city')) features = q.startsWith('ch') ? CHIA_AREA : []
    else if (layers.includes('street')) {
      if (opts.streets?.[q]) features = opts.streets[q] ?? []
      else if (q === 'calle 7') features = CALLE_7
      else if (q === 'carrera 3a') features = CARRERA_3A
    } else if (q.includes('mirador del parque')) features = MIRADOR_PARQUE_POI
    return json({ features })
  }
  return { fn, calls }
}

const service = (f = fakePhoton()) =>
  createGeoService(cfg, { cache: createMemoryGeoCache(), fetch: f.fn, logger: log })

describe('dirección colombiana → cruce aproximado en el municipio', () => {
  it('«Calle 7 #3A-2 a 3A-104» en Chía: a pocos metros del Edificio Mirador del Parque (nunca Medellín)', async () => {
    const f = fakePhoton()
    const r = await service(f).search({
      q: 'Calle 7 #3A-2 a 3A-104',
      city: 'Chía',
      state: 'Cundinamarca',
      limit: 6,
    })
    expect(r.available).toBe(true)
    expect(r.area).toMatchObject({ name: 'Chía', state: 'Cundinamarca' })
    expect(r.items).toHaveLength(1)
    const place = r.items[0]
    expect(place).toMatchObject({
      name: 'Calle 7 #3A-2 a 3A-104',
      street: 'Calle 7',
      houseNumber: '# 3A-2 a 3A-104',
      neighbourhood: 'Canelón',
      city: 'Chía',
      state: 'Cundinamarca',
      precision: 'cruce',
      cross: 'Carrera 3A',
    })
    expect(distanceMeters(place ?? MIRADOR_PARQUE, MIRADOR_PARQUE)).toBeLessThan(80)
    // Todas las búsquedas por nombre llevan la caja de Chía.
    const named = f.calls.filter(
      (u) =>
        u.pathname === '/api' &&
        u.searchParams.has('layer') &&
        !u.searchParams.getAll('layer').includes('city'),
    )
    expect(named.length).toBeGreaterThan(0)
    for (const u of named)
      expect(u.searchParams.get('bbox')).toBe('-74.0805,4.8734,-73.98502,4.99802')
  })

  it('la placa desplaza el punto por la vía principal (rango → su punto medio)', async () => {
    const geo = service()
    const corner = (await geo.search({ q: 'Calle 7 # 3A-2', city: 'Chía', limit: 6 })).items[0]
    const range = (await geo.search({ q: 'Calle 7 # 3A-2 a 3A-104', city: 'Chía', limit: 6 }))
      .items[0]
    expect(corner && range).toBeTruthy()
    if (!corner || !range) return
    // 2 m frente a 53 m desde la esquina: ~51 m entre los dos puntos.
    expect(distanceMeters(corner, range)).toBeGreaterThan(35)
    expect(distanceMeters(corner, range)).toBeLessThan(70)
  })

  it('la ciudad escrita en la dirección manda sobre la del formulario', async () => {
    const r = await service().search({ q: 'Calle 7 # 3A-2, Chía', city: 'Medellín', limit: 6 })
    expect(r.area?.name).toBe('Chía')
    expect(r.items[0]?.city).toBe('Chía')
  })

  it('sin ciudad en el formulario usa la de la inmobiliaria', async () => {
    const r = await service().search({ q: 'Calle 7 # 3A-2', limit: 6 }, { defaultCity: 'Chía' })
    expect(r.area?.name).toBe('Chía')
    expect(r.items[0]?.precision).toBe('cruce')
  })

  it('si no aparece la vía del cruce devuelve la vía (precisión "via")', async () => {
    const r = await service().search({ q: 'Calle 7 # 99-10', city: 'Chía', limit: 6 })
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({
      precision: 'via',
      street: 'Calle 7',
      city: 'Chía',
      cross: 'Carrera 99',
    })
  })

  it('si no aparece ninguna vía: sin resultados pero con el municipio (la web centra ahí)', async () => {
    const r = await service().search({ q: 'Calle 300 # 1-2', city: 'Chía', limit: 6 })
    expect(r).toMatchObject({ items: [], available: true, area: { name: 'Chía' } })
  })

  it('las vías de otro cuadrante o letra no cuentan ("Calle 7 Sur" ≠ "Calle 7")', async () => {
    const r = await service().search({ q: 'Calle 7 # 3A-2', city: 'Chía', limit: 6 })
    const place = r.items[0]
    // La Calle 7 Sur está a ~1,6 km al suroeste: el punto no puede estar allí.
    expect(
      distanceMeters(place ?? { lat: 0, lng: 0 }, { lat: 4.9093981, lng: -74.0382374 }),
    ).toBeGreaterThan(1000)
  })

  it('un tramo de otra ciudad dentro de la caja no cuenta (Soacha en la caja de Bogotá)', async () => {
    const otra = CALLE_7.map((f) => ({ ...f, properties: { ...f.properties, city: 'Tabio' } }))
    const r = await service(fakePhoton({ streets: { 'calle 7': otra } })).search({
      q: 'Calle 7 # 3A-2',
      city: 'Chía',
      limit: 6,
    })
    expect(r).toMatchObject({ items: [], area: { name: 'Chía' } })
  })

  it('también busca la vía por su ordinal ("Calle Séptima") y la reconoce', async () => {
    const f = fakePhoton({
      streets: {
        'calle 7': [],
        'calle séptima': CALLE_7.map((x) => ({
          ...x,
          properties: { ...x.properties, name: 'Calle Séptima' },
        })),
      },
    })
    const r = await service(f).search({ q: 'Calle 7 # 3A-2', city: 'Chía', limit: 6 })
    expect(f.calls.some((u) => u.searchParams.get('q') === 'Calle Séptima')).toBe(true)
    expect(r.items[0]?.precision).toBe('cruce')
  })

  it('si Photon falla a mitad del cálculo responde degradado (sin lanzar)', async () => {
    const f = fakePhoton({ down: (u) => u.pathname === '/reverse' })
    const r = await service(f).search({ q: 'Calle 7 # 3A-2', city: 'Chía', limit: 6 })
    expect(r).toMatchObject({ available: false, items: [] })
  })
})

describe('lugares con nombre dentro del municipio', () => {
  it('«Edificio Mirador del Parque» con ciudad Chía: caja del municipio y nada fuera de él', async () => {
    const f = fakePhoton()
    const r = await service(f).search({ q: 'Edificio Mirador del Parque', city: 'Chía', limit: 6 })
    expect(r.items.map((p) => p.city)).toEqual(['Chía'])
    expect(r.items[0]?.name).toBe('Edificio Mirador del Parque')
    const call = f.calls.find((u) => u.searchParams.get('q') === 'Edificio Mirador del Parque')
    expect(call?.searchParams.get('bbox')).toBeTruthy()
    // Sesgo de cercanía en el centro de Chía, no en Medellín.
    expect(call?.searchParams.get('lat')).toBe('4.91728')
  })

  it('sin ciudad (ni de la inmobiliaria) se busca en todo el país sin caja', async () => {
    const f = fakePhoton()
    const r = await service(f).search({ q: 'Edificio Mirador del Parque', limit: 6 })
    expect(r.area).toBeNull()
    expect(f.calls.every((u) => !u.searchParams.has('bbox'))).toBe(true)
  })
})

describe('municipio (/v1/geo/area)', () => {
  it('centro del casco urbano y caja del límite municipal', async () => {
    const r = await service().area({ city: 'Chia', state: 'Cundinamarca' })
    expect(r).toMatchObject({
      available: true,
      area: { name: 'Chía', state: 'Cundinamarca', lat: 4.91728, lng: -74.02558 },
    })
  })

  it('municipio desconocido → null; sin ciudad → null sin consultar', async () => {
    const f = fakePhoton()
    const geo = service(f)
    expect((await geo.area({ city: 'Ciudad Inventada' })).area).toBeNull()
    const calls = f.calls.length
    expect(await geo.area({})).toMatchObject({ area: null, available: true })
    expect(f.calls.length).toBe(calls)
  })
})

describe('apoyos', () => {
  it('metros de la placa: rango → punto medio, con tope', () => {
    expect(placaMeters({ distance: 2, distanceEnd: 104 })).toBe(53)
    expect(placaMeters({ distance: 30, distanceEnd: null })).toBe(30)
    expect(placaMeters({ distance: null, distanceEnd: null })).toBe(0)
    expect(placaMeters({ distance: 900, distanceEnd: null })).toBe(300)
  })

  it('municipios candidatos: dirección > formulario > inmobiliaria', () => {
    const typed = { city: 'Chía', state: null }
    expect(searchPlaces({ city: 'Cota', state: 'Cundinamarca' }, undefined, typed)).toEqual([
      { city: 'Chía', state: null },
      { city: 'Cota', state: 'Cundinamarca' },
    ])
    expect(searchPlaces({ city: 'chia', state: 'Cundinamarca' }, undefined, typed)).toEqual([
      { city: 'Chía', state: 'Cundinamarca' },
    ])
    expect(
      searchPlaces({ city: 'Cota', state: 'Cundinamarca' }, { defaultCity: 'Bogotá' }, null),
    ).toEqual([{ city: 'Cota', state: 'Cundinamarca' }])
    expect(searchPlaces({}, { defaultCity: 'Bogotá' }, null)).toEqual([
      { city: 'Bogotá', state: null },
    ])
    expect(searchPlaces({ city: '  ' }, {}, null)).toEqual([])
  })

  it('lo escrito tras la placa que no es un municipio (un barrio) no quita la ciudad del formulario', async () => {
    const r = await service().search({
      q: 'Calle 7 # 3A-2 Barrio Inventado',
      city: 'Chía',
      limit: 6,
    })
    expect(r.area?.name).toBe('Chía')
    const r2 = await service().search({ q: 'Calle 7 # 3A-2, Capellanía', city: 'Chía', limit: 6 })
    expect(r2.area?.name).toBe('Chía')
    expect(r2.items[0]?.precision).toBe('cruce')
  })
})
