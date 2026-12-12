import {
  type PortalHighlights,
  type PortalMapPoint,
  type PortalPropertyPage,
  portalHighlightsSchema,
  portalMapPointSchema,
  portalPropertyPageSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * Portal público multi-inmobiliaria: dos inmobiliarias visibles a la vez, filtros,
 * coherencia de estado (vendida/arrendada/inactiva desaparece de portal, catálogo, ficha, mapa
 * y sitemap con caché ≤ 60 s). sin formularios de contacto (las rutas retiradas dan 404).
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
const MARK = `portal${uniq()}`
const ids: Record<string, string> = {}

async function getJson<T>(path: string) {
  const res = await t.app.request(path)
  return {
    status: res.status,
    cache: res.headers.get('cache-control'),
    body: (await res.json()) as { data: T; error?: { code: string } },
  }
}

function post(path: string, body: unknown, ip = '203.0.113.10') {
  return t.app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, origin: ORIGIN },
    body: JSON.stringify(body),
  })
}

beforeAll(async () => {
  t = await buildIntApp(
    {
      BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN,
      RATE_LIMIT_ENABLED: 'true',
      PUBLIC_APP_URL: 'https://app.test',
    },
    { constants: { RATE_LIMIT_MAX: 1000 } },
  )
  A = await registerTenant(t.app, `Portal A ${uniq()}`)
  B = await registerTenant(t.app, `Portal B ${uniq()}`)
  await t.admin`
    update public.tenants set public_settings = ${t.admin.json({ show_prices: false, whatsapp_contact: '+573005550102' })}
     where id = ${B.tenantId}`
  const rows = await t.admin<{ id: string; title: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, is_for_rent, price, rent_price,
       city, state, zone, address, bedrooms, bathrooms, built_area, images, status, is_featured,
       latitude, longitude, location_precision)
    values
      (${A.tenantId}, ${`${MARK} Apto A`}, 'apartment', 'sale', true, false, 400000000, null,
       'Medellín', 'Antioquia', 'Laureles', 'Calle privada 1', 3, 2, 90, '{/media/a/1.jpg}', 'active', true,
       6.2442, -75.5812, 'exact'),
      (${A.tenantId}, ${`${MARK} Casa A`}, 'house', 'rent', false, true, 0, 3500000,
       'Envigado', 'Antioquia', 'Zúñiga', null, 4, 3, 180, '{/media/a/2.jpg}', 'active', false,
       6.17, -75.58, 'approximate'),
      (${A.tenantId}, ${`${MARK} Vendida A`}, 'house', 'sale', true, false, 500000000, null,
       'Medellín', 'Antioquia', null, null, 3, 2, 120, '{/media/a/3.jpg}', 'sold', false, null, null, 'exact'),
      (${B.tenantId}, ${`${MARK} Oficina B`}, 'office', 'sale', true, false, 800000000, null,
       'Cali', 'Valle', 'Granada', null, 0, 1, 60, '{/media/b/1.jpg}', 'active', false,
       3.45, -76.53, 'exact')
    returning id, title`
  for (const r of rows) ids[r.title.replace(`${MARK} `, '')] = r.id
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const portal = (query = '') =>
  getJson<PortalPropertyPage>(`/public/portal/properties?search=${MARK}${query}`)

describe('portal público', () => {
  it('muestra a la vez las activas de las DOS inmobiliarias, con su inmobiliaria y sin privados', async () => {
    const res = await portal()
    expect(res.status).toBe(200)
    expect(res.cache).toMatch(/max-age=30\b/)
    const page = portalPropertyPageSchema.parse(res.body.data)
    expect(page.items.map((p) => p.title.replace(`${MARK} `, '')).sort()).toEqual([
      'Apto A',
      'Casa A',
      'Oficina B',
    ])
    const slugs = new Set(page.items.map((p) => p.tenant.slug))
    expect(slugs).toEqual(new Set([A.tenantSlug, B.tenantSlug]))
    expect(page.items.find((p) => p.tenant.slug === B.tenantSlug)?.tenant.showPrices).toBe(false)
    const raw = JSON.stringify(res.body)
    for (const secret of ['Calle privada', A.tenantId, B.tenantId, 'tenantId', 'ownerId']) {
      expect(raw).not.toContain(secret)
    }
  })

  it('filtros: operación, tipo, habitaciones, baños, área, precio, orden e inmobiliaria fija', async () => {
    const titles = async (q: string) =>
      (await portal(q)).body.data.items.map((p) => p.title.replace(`${MARK} `, ''))
    expect(await titles('&operationType=rent')).toEqual(['Casa A'])
    expect(await titles('&propertyType=office')).toEqual(['Oficina B'])
    expect(await titles('&bedroomsMin=4')).toEqual(['Casa A'])
    expect(await titles('&bathroomsMin=2&sort=price_asc')).toEqual(['Casa A', 'Apto A'])
    expect(await titles('&areaMin=100&areaMax=200')).toEqual(['Casa A'])
    expect(await titles('&operationType=sale&priceMax=500000000')).toEqual(['Apto A'])
    // SEC-11: B oculta sus precios → su inmueble va al final en ambos órdenes (sin oráculo).
    expect(await titles('&sort=price_desc&operationType=sale')).toEqual(['Apto A', 'Oficina B'])
    expect(await titles(`&tenant=${B.tenantSlug}`)).toEqual(['Oficina B'])
    expect(await titles('&sort=area_desc')).toEqual(['Casa A', 'Apto A', 'Oficina B'])
    expect((await portal('&tenant=no-existe-xyz')).status).toBe(404)
    expect((await portal('&sort=nope')).status).toBe(400)
  })

  it('mapa: coordenadas públicas (aproximada desplazada) y precio oculto si la inmobiliaria lo pide', async () => {
    const res = await getJson<PortalMapPoint[]>(`/public/portal/map?search=${MARK}`)
    expect(res.status).toBe(200)
    const points = res.body.data.map((p) => portalMapPointSchema.parse(p))
    expect(points.map((p) => p.id).sort()).toEqual(
      [ids['Apto A'], ids['Casa A'], ids['Oficina B']].sort(),
    )
    const casa = points.find((p) => p.id === ids['Casa A'])
    expect(casa?.approximate).toBe(true)
    // El punto público se desplaza 150–350 m en una dirección derivada del id (aleatorio en la
    // prueba): si cae casi este-oeste la latitud redondeada no cambia, así que se mide la distancia.
    const dLat = (((casa?.latitude ?? 0) - 6.17) * Math.PI) / 180
    const dLng = (((casa?.longitude ?? 0) + 75.58) * Math.PI) / 180
    const metros = 6_371_000 * Math.hypot(dLat, dLng * Math.cos((6.17 * Math.PI) / 180))
    expect(metros).toBeGreaterThan(80) // 150 m como mínimo, menos el redondeo a 3 decimales
    expect(points.find((p) => p.id === ids['Oficina B'])?.price).toBeNull()
    expect(points.find((p) => p.id === ids['Apto A'])).toMatchObject({
      price: 400000000,
      latitude: 6.2442,
    })
  })

  it('dirección en la ficha solo con ubicación exacta; aproximada nunca (ni en el listado)', async () => {
    await t.admin`update public.properties set address = 'Carrera secreta 9' where id = ${ids['Casa A'] as string}`
    const exact = await getJson<{ address: string | null }>(
      `/public/catalog/${A.tenantSlug}/properties/${ids['Apto A']}`,
    )
    expect(exact.body.data.address).toBe('Calle privada 1')
    const approx = await getJson<{ address: string | null; zone: string | null }>(
      `/public/catalog/${A.tenantSlug}/properties/${ids['Casa A']}`,
    )
    expect(approx.body.data.address).toBeNull()
    expect(approx.body.data.zone).toBe('Zúñiga')
    expect(JSON.stringify(approx.body)).not.toContain('Carrera secreta')
    const list = JSON.stringify((await portal()).body)
    expect(list).not.toContain('Carrera secreta')
    expect(list).not.toContain('Calle privada')
  })

  it('inicio curado: totales, ciudades con portada, destacados y recientes (solo activas)', async () => {
    const res = await getJson<PortalHighlights>(`/public/portal/highlights?tenant=${A.tenantSlug}`)
    expect(res.status).toBe(200)
    expect(res.cache).toMatch(/max-age=30\b/)
    const h = portalHighlightsSchema.parse(res.body.data)
    // La vendida no cuenta: 2 activas (una en venta y otra en arriendo).
    expect(h.totals).toEqual({ all: 2, sale: 1, rent: 1 })
    expect(h.cities.map((c) => [c.city, c.count, c.cover]).sort()).toEqual([
      ['Envigado', 1, '/media/a/2.jpg'],
      ['Medellín', 1, '/media/a/1.jpg'],
    ])
    // Menos de 4 marcadas: se completa con el orden por defecto (destacada primero).
    expect(h.featured.map((p) => p.id)).toEqual([ids['Apto A'], ids['Casa A']])
    expect(h.recent.map((p) => p.id).sort()).toEqual([ids['Apto A'], ids['Casa A']].sort())
    expect(h.featured.every((p) => p.tenant.slug === A.tenantSlug)).toBe(true)
    const raw = JSON.stringify(res.body)
    for (const secret of ['Calle privada', A.tenantId, 'tenantId', ids['Vendida A'] ?? 'x']) {
      expect(raw).not.toContain(secret)
    }
    expect((await getJson('/public/portal/highlights?tenant=no-existe-xyz')).status).toBe(404)
  })

  it('coherencia: al marcarla vendida desaparece de portal, catálogo, ficha, mapa y sitemap', async () => {
    const id = ids['Apto A'] as string
    expect((await getJson(`/public/catalog/${A.tenantSlug}/properties/${id}`)).status).toBe(200)
    await t.admin`update public.properties set status = 'sold' where id = ${id}`
    const titles = (await portal()).body.data.items.map((p) => p.id)
    expect(titles).not.toContain(id)
    const catalog = await getJson<PortalPropertyPage>(`/public/catalog/${A.tenantSlug}/properties`)
    expect(catalog.body.data.items.map((p) => p.id)).not.toContain(id)
    const detail = await getJson(`/public/catalog/${A.tenantSlug}/properties/${id}`)
    const missing = await getJson(
      `/public/catalog/${A.tenantSlug}/properties/00000000-0000-4000-8000-000000000000`,
    )
    expect(detail.status).toBe(404)
    expect(detail.body).toEqual(missing.body) // mismo 404 genérico que uno inexistente
    const map = await getJson<PortalMapPoint[]>(`/public/portal/map?search=${MARK}`)
    expect(map.body.data.map((p) => p.id)).not.toContain(id)
    const sitemap = await t.app.request('/seo/sitemap.xml')
    expect(sitemap.headers.get('cache-control')).toBe('public, max-age=30')
    expect(await sitemap.text()).not.toContain(id)
    // Arrendada e inactiva tampoco se publican.
    for (const status of ['rented', 'inactive'] as const) {
      await t.admin`update public.properties set status = ${status} where id = ${ids['Oficina B'] as string}`
      expect((await portal()).body.data.items.map((p) => p.id)).not.toContain(ids['Oficina B'])
    }
    await t.admin`update public.properties set status = 'active' where id in ${t.admin([id, ids['Oficina B'] as string])}`
  })

  it('catálogo desactivado: sus propiedades salen del portal', async () => {
    await t.admin`
      update public.tenants set public_settings = ${t.admin.json({ catalog_enabled: false, whatsapp_contact: '+573005550102' })}
       where id = ${B.tenantId}`
    const items = (await portal()).body.data.items
    expect(items.some((p) => p.tenant.slug === B.tenantSlug)).toBe(false)
    await t.admin`
      update public.tenants set public_settings = ${t.admin.json({ show_prices: false, whatsapp_contact: '+573005550102' })}
       where id = ${B.tenantId}`
  })
})

describe('Sin formularios de contacto públicos', () => {
  it('«Me interesa» / «Solicitar visita» y «Déjanos tus datos» ya no existen: 404 y nada se guarda', async () => {
    const body = {
      name: 'Laura Gómez',
      phone: '300 555 1234',
      consent: true,
      intent: 'visit',
      topic: 'other',
    }
    const missing = await post(`/public/catalog/${A.tenantSlug}/no-existe-${uniq()}`, body)
    expect(missing.status).toBe(404)
    const generic = await missing.json()
    const routes = [
      `/public/catalog/${A.tenantSlug}/properties/${ids['Casa A'] as string}/interest`,
      `/public/catalog/${A.tenantSlug}/contact`,
    ]
    for (const path of routes) {
      const res = await post(path, body)
      expect(res.status).toBe(404)
      // El mismo 404 genérico que cualquier ruta inexistente (no revela que existió).
      expect(await res.json()).toEqual(generic)
    }
    expect(await t.admin`select 1 from public.leads where phone = '+573005551234'`).toHaveLength(0)
  })
})
