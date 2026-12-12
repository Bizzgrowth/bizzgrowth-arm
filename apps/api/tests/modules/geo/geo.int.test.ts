import {
  APPROXIMATE_RADIUS_METERS,
  type GeoAreaResult,
  type GeoNearbyResult,
  type GeoReverseResult,
  type GeoSearchResult,
  geoAreaResultSchema,
  geoNearbyResultSchema,
  geoSearchResultSchema,
  type PropertyDetail,
  type PublicProperty,
  type PublicPropertyPage,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { distanceMeters } from '../../../src/modules/geo/geometry'
import {
  AROUND_CORNER,
  CALLE_7,
  CARRERA_3A,
  CHIA_AREA,
  MIRADOR_PARQUE,
} from '../../support/geo-chia'
import { type HttpMock, type MockReply, startHttpMock } from '../../support/http-mock'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * Integración del módulo de mapas: rutas /v1/geo/* y el endpoint público de lugares
 * cercanos contra la BD de prueba, con proveedores simulados (sin red).
 */

let photon: HttpMock
let nominatim: HttpMock
let overpass: HttpMock
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let overpassReply: () => MockReply = () => ({ json: { elements: [] } })

const REAL = { lat: 6.2442, lng: -75.5812 }

const photonFeature = {
  geometry: { coordinates: [-75.5912, 6.2456] },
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
}

beforeAll(async () => {
  // municipio y vías de Chía según la capa pedida; el resto, la respuesta de siempre.
  photon = await startHttpMock({
    'GET /api': ({ query }) => {
      const layers = query.getAll('layer')
      const q = (query.get('q') ?? '').toLowerCase()
      if (layers.includes('city'))
        return { json: { features: q.startsWith('ch') ? CHIA_AREA : [] } }
      if (layers.includes('street')) {
        return {
          json: { features: q === 'calle 7' ? CALLE_7 : q === 'carrera 3a' ? CARRERA_3A : [] },
        }
      }
      return { json: { features: [photonFeature] } }
    },
    'GET /reverse': () => ({ json: { features: AROUND_CORNER } }),
  })
  nominatim = await startHttpMock({
    'GET /reverse': () => ({
      json: {
        osm_type: 'node',
        osm_id: 5,
        lat: '6.2442',
        lon: '-75.5812',
        address: { road: 'Calle 50', house_number: '46', city: 'Medellín', country_code: 'co' },
      },
    }),
  })
  overpass = await startHttpMock({ 'POST /api/interpreter': () => overpassReply() })
  t = await buildIntApp(
    { GEO_PHOTON_URL: photon.url },
    {
      constants: {
        GEO_NOMINATIM_URL: nominatim.url,
        GEO_OVERPASS_URL: `${overpass.url}/api/interpreter`,
        GEO_MIN_INTERVAL_MS: 0,
        GEO_TIMEOUT_MS: 2000,
      },
    },
  )
  A = await registerTenant(t.app, `Mapas A ${uniq()}`)
})

afterAll(async () => {
  await t.admin`delete from public.geo_cache`
  await cleanupTestData(t.admin)
  await t.close()
  await Promise.all([photon.close(), nominatim.close(), overpass.close()])
})

describe('/v1/geo', () => {
  it('exige sesión', async () => {
    const anon = new Client(t.app)
    expect((await anon.get('/v1/geo/search?q=medellin')).status).toBe(401)
  })

  it('valida la consulta (400 con menos de 3 caracteres)', async () => {
    const res = await A.client.get('/v1/geo/search?q=ab')
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
  })

  it('autocompletar: Photon → resultado normalizado y luego desde la caché de PostgreSQL', async () => {
    const q = `carrera 70 ${uniq()}`
    const first = await A.client.get<GeoSearchResult>(
      `/v1/geo/search?q=${encodeURIComponent(q)}&lat=6.24&lng=-75.58`,
    )
    expect(first.status).toBe(200)
    const data = geoSearchResultSchema.parse(first.body.data)
    expect(data).toMatchObject({ available: true, source: 'provider' })
    expect(data.items[0]).toMatchObject({ name: 'Carrera 70 44-21', neighbourhood: 'Laureles' })
    const call = photon.calls.at(-1)
    expect(call?.headers['user-agent']).toMatch(/^BizzgrowthARM\//)
    const [row] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.geo_cache where kind = 'search' and expires_at > now()`
    expect(row?.n).toBeGreaterThan(0)
    const before = photon.calls.length
    const again = await A.client.get<GeoSearchResult>(
      `/v1/geo/search?q=${encodeURIComponent(q.toUpperCase())}&lat=6.24&lng=-75.58`,
    )
    expect(again.body.data.source).toBe('cache')
    expect(photon.calls.length).toBe(before)
  })

  it('Dirección colombiana con la ciudad del formulario → cruce en Chía', async () => {
    const q = encodeURIComponent('Calle 7 #3A-2 a 3A-104')
    const res = await A.client.get<GeoSearchResult>(
      `/v1/geo/search?q=${q}&city=${encodeURIComponent('Chía')}&state=Cundinamarca`,
    )
    expect(res.status).toBe(200)
    const data = geoSearchResultSchema.parse(res.body.data)
    expect(data.area).toMatchObject({ name: 'Chía', state: 'Cundinamarca' })
    expect(data.items[0]).toMatchObject({ precision: 'cruce', city: 'Chía', cross: 'Carrera 3A' })
    expect(distanceMeters(data.items[0] ?? REAL, MIRADOR_PARQUE)).toBeLessThan(80)
  })

  it('Sin ciudad en el formulario usa la de la inmobiliaria; /area centra en ella', async () => {
    await t.admin`
      update public.tenants
         set public_settings = public_settings || ${t.admin.json({ city: 'Chía' })}
       where id = ${A.tenantId}`
    try {
      const area = await A.client.get<GeoAreaResult>('/v1/geo/area')
      expect(area.status).toBe(200)
      expect(geoAreaResultSchema.parse(area.body.data).area).toMatchObject({
        name: 'Chía',
        lat: 4.91728,
        lng: -74.02558,
      })
      const search = await A.client.get<GeoSearchResult>(
        `/v1/geo/search?q=${encodeURIComponent('Calle 7 # 3A-2')}`,
      )
      expect(search.body.data.items[0]).toMatchObject({ precision: 'cruce', city: 'Chía' })
      // Una ciudad que no existe: sin área (la web avisa y no inventa un punto).
      const none = await A.client.get<GeoAreaResult>('/v1/geo/area?city=Ciudad%20Inventada')
      expect(none.body.data).toMatchObject({ area: null, available: true })
    } finally {
      await t.admin`
        update public.tenants set public_settings = public_settings - 'city' where id = ${A.tenantId}`
    }
  })

  it('reverse con Nominatim', async () => {
    const res = await A.client.get<GeoReverseResult>('/v1/geo/reverse?lat=6.2442&lng=-75.5812')
    expect(res.status).toBe(200)
    expect(res.body.data.place).toMatchObject({ name: 'Calle 50 46', city: 'Medellín' })
  })

  it('cercanos: si Overpass falla responde 200 con available=false (y no cachea el error)', async () => {
    overpassReply = () => ({ status: 504, text: 'timeout' })
    const down = await A.client.get<GeoNearbyResult>('/v1/geo/nearby?lat=6.2001&lng=-75.5701')
    expect(down.status).toBe(200)
    expect(down.body.data).toMatchObject({ available: false, items: [], source: 'none' })
    overpassReply = () => ({
      json: {
        elements: [
          {
            type: 'node',
            id: 1,
            lat: 6.201,
            lon: -75.5701,
            tags: { amenity: 'school', name: 'Colegio San José' },
          },
        ],
      },
    })
    const up = await A.client.get<GeoNearbyResult>(
      '/v1/geo/nearby?lat=6.2001&lng=-75.5701&radius=800',
    )
    const data = geoNearbyResultSchema.parse(up.body.data)
    expect(data.available).toBe(true)
    expect(data.items[0]).toMatchObject({ name: 'Colegio San José', category: 'school' })
    expect(data.radius).toBe(800)
  })
})

describe('ubicación aproximada de la propiedad', () => {
  let approxId = ''
  let exactId = ''
  let noCoordsId = ''

  beforeAll(async () => {
    const base = {
      title: 'Apartamento con mapa',
      propertyType: 'apartment',
      operationType: 'sale',
      price: 350_000_000,
      city: 'Medellín',
      state: 'Antioquia',
      images: ['/media/x/1.jpg'],
      latitude: REAL.lat,
      longitude: REAL.lng,
    }
    const approx = await A.client.post<PropertyDetail>('/v1/properties', base)
    expect(approx.status).toBe(201)
    // Por defecto: aproximada (privacidad del propietario).
    expect(approx.body.data.locationPrecision).toBe('approximate')
    expect(approx.body.data.latitude).toBe(REAL.lat)
    approxId = approx.body.data.id
    const exact = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: 'Local con punto exacto',
      locationPrecision: 'exact',
    })
    exactId = exact.body.data.id
    const none = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: 'Lote sin coordenadas',
      latitude: null,
      longitude: null,
    })
    noCoordsId = none.body.data.id
    await t.admin`
      update public.tenants set public_settings = ${t.admin.json({
        catalog_enabled: true,
        // sin número de contacto público la inmobiliaria no se publica.
        whatsapp_contact: '+573001234567',
      })}
       where id = ${A.tenantId}`
  })

  it('al guardar con coordenadas precalienta los cercanos (punto interno y público)', async () => {
    overpassReply = () => ({ json: { elements: [] } })
    const before = overpass.calls.length
    const res = await A.client.patch<PropertyDetail>(`/v1/properties/${approxId}`, {
      latitude: 6.2601,
      longitude: -75.5701,
    })
    expect(res.status).toBe(200)
    // En segundo plano: espera breve a que lleguen las dos consultas.
    for (let i = 0; i < 50 && overpass.calls.length < before + 2; i++) {
      await new Promise((r) => setTimeout(r, 20))
    }
    const bodies = overpass.calls.slice(before).map((c) => decodeURIComponent(String(c.body)))
    expect(bodies.some((b) => b.includes('6.260100,-75.570100'))).toBe(true)
    expect(bodies).toHaveLength(2)
    await A.client.patch(`/v1/properties/${approxId}`, { latitude: REAL.lat, longitude: REAL.lng })
  })

  it('PATCH cambia la precisión y valida el valor', async () => {
    const bad = await A.client.patch(`/v1/properties/${exactId}`, { locationPrecision: 'casi' })
    expect(bad.status).toBe(400)
    const ok = await A.client.patch<PropertyDetail>(`/v1/properties/${exactId}`, {
      locationPrecision: 'exact',
    })
    expect(ok.body.data.locationPrecision).toBe('exact')
  })

  it('el catálogo público NUNCA entrega el punto exacto de una propiedad aproximada', async () => {
    const res = await t.app.request(`/public/catalog/${A.tenantSlug}/properties/${approxId}`)
    const p = ((await res.json()) as { data: PublicProperty }).data
    expect(p.locationPrecision).toBe('approximate')
    expect(p.latitude).not.toBe(REAL.lat)
    const d = distanceMeters(REAL, { lat: p.latitude ?? 0, lng: p.longitude ?? 0 })
    expect(d).toBeGreaterThan(100)
    expect(d).toBeLessThan(APPROXIMATE_RADIUS_METERS)
    // El listado y el SEO usan las mismas coordenadas públicas.
    const list = await t.app.request(`/public/catalog/${A.tenantSlug}/properties?pageSize=48`)
    const items = ((await list.json()) as { data: PublicPropertyPage }).data.items
    const inList = items.find((i) => i.id === approxId)
    expect(inList?.latitude).toBe(p.latitude)
    expect(JSON.stringify(inList)).not.toContain(String(REAL.lng))
    const exact = await t.app.request(`/public/catalog/${A.tenantSlug}/properties/${exactId}`)
    const e = ((await exact.json()) as { data: PublicProperty }).data
    expect(e).toMatchObject({ locationPrecision: 'exact', latitude: REAL.lat, longitude: REAL.lng })
  })

  it('cercanos públicos: solo publicadas, con las coordenadas públicas', async () => {
    overpassReply = () => ({ json: { elements: [] } })
    const pub = await t.app.request(`/public/catalog/${A.tenantSlug}/properties/${approxId}`)
    const p = ((await pub.json()) as { data: PublicProperty }).data
    const before = overpass.calls.length
    const res = await t.app.request(
      `/public/catalog/${A.tenantSlug}/properties/${approxId}/nearby?radius=600`,
    )
    expect(res.status).toBe(200)
    const data = ((await res.json()) as { data: GeoNearbyResult }).data
    expect(data.center).toEqual({ lat: p.latitude, lng: p.longitude })
    expect(data.radius).toBe(600)
    const body = String(overpass.calls.at(-1)?.body ?? '')
    expect(overpass.calls.length).toBe(before + 1)
    expect(body).not.toContain(String(REAL.lng))
    // Sin coordenadas → 404; propiedad inexistente o de otro catálogo → 404.
    const none = await t.app.request(
      `/public/catalog/${A.tenantSlug}/properties/${noCoordsId}/nearby`,
    )
    expect(none.status).toBe(404)
    await A.client.patch(`/v1/properties/${exactId}`, { status: 'inactive' })
    const inactive = await t.app.request(
      `/public/catalog/${A.tenantSlug}/properties/${exactId}/nearby`,
    )
    expect(inactive.status).toBe(404)
    const other = await t.app.request(
      `/public/catalog/no-existe-${uniq()}/properties/${approxId}/nearby`,
    )
    expect(other.status).toBe(404)
  })

  it('la caché geo no es accesible para app_user (RLS forzada sin políticas)', async () => {
    const rows = await t.su<{ rls: boolean; forced: boolean }[]>`
      select relrowsecurity as rls, relforcerowsecurity as forced
        from pg_class where oid = 'public.geo_cache'::regclass`
    expect(rows[0]).toEqual({ rls: true, forced: true })
    const [grant] = await t.su<{ ok: boolean }[]>`
      select has_table_privilege('app_user', 'public.geo_cache', 'select') as ok`
    expect(grant?.ok).toBe(false)
  })
})
