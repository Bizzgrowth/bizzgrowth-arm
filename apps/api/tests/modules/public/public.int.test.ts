import {
  type PublicProperty,
  type PublicPropertyPage,
  type PublicTenant,
  publicPropertyPageSchema,
  publicPropertySchema,
  publicTenantSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type HttpMock, startHttpMock } from '../../support/http-mock'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  uniq,
} from '../../support/int-app'

const INDEX = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="description" content="Bizzgrowth ARM: CRM inmobiliario" />
    <title>Bizzgrowth ARM</title>
    <script src="/theme-init.js"></script>
  </head>
  <body><div id="root"></div><script type="module" src="/assets/index-abc.js"></script></body>
</html>`

const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'

const XSS_TITLE = `Casa </title><script>alert("xss")</script> bonita`

let web: HttpMock
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
const ids: Record<string, string> = {}

async function getJson<T>(path: string, headers: Record<string, string> = {}) {
  const res = await t.app.request(path, { headers })
  return { status: res.status, body: (await res.json()) as { data: T; error?: { code: string } } }
}

beforeAll(async () => {
  web = await startHttpMock({
    'GET /index.html': () => ({ text: INDEX, contentType: 'text/html' }),
  })
  t = await buildIntApp(
    {
      WEB_INTERNAL_URL: `${web.url}/index.html`,
      PUBLIC_APP_URL: 'https://app.test',
      // El cliente de pruebas envía el origen de desarrollo: debe ser de confianza (CSRF de /auth/*).
      BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN,
      RATE_LIMIT_ENABLED: 'true',
    },
    { constants: { RATE_LIMIT_MAX: 1000 } },
  )
  A = await registerTenant(t.app, `Catálogo A ${uniq()}`)
  B = await registerTenant(t.app, `Catálogo B ${uniq()}`)
  await t.admin`
    update public.tenants
       set public_settings = ${t.admin.json({
         headline: 'Tu hogar en <Medellín>',
         city: 'Medellín',
         show_prices: true,
         whatsapp_contact: '+573005550101',
       })},
           settings = ${t.admin.json({ secreto: 'no-debe-salir' })},
           bot_prompt = 'PROMPT PRIVADO'
     where id = ${A.tenantId}`
  const [owner] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, email)
    values (${A.tenantId}, 'Dueño Privado', '+573005556666', 'dueno@privado.test') returning id`
  const rows = await t.admin<{ id: string; title: string }[]>`
    insert into public.properties
      (tenant_id, title, description, property_type, operation_type, is_for_sale, is_for_rent, price, rent_price,
       city, state, zone, address, bedrooms, stratum, amenities, images, status, is_featured, owner_id)
    values
      (${A.tenantId}, 'Apto Laureles', 'Luminoso y amplio', 'apartment', 'sale', true, false, 400000000, null,
       'Medellín', 'Antioquia', 'Laureles', 'Calle secreta 1', 3, 4, '{pool,gym}', '{/media/a/1.jpg}', 'active', true, ${owner?.id ?? null}),
      (${A.tenantId}, 'Casa Envigado', null, 'house', 'rent', false, true, 0, 3500000,
       'Envigado', 'Antioquia', 'Zúñiga', null, 4, 5, '{gym}', '{/media/a/2.jpg,/media/a/3.jpg}', 'active', false, null),
      (${A.tenantId}, ${XSS_TITLE}, 'Descripción con <b>html</b> & "comillas"', 'house', 'sale', true, false, 900000000, null,
       'Medellín', 'Antioquia', 'El Poblado', null, 5, 6, '{}', '{javascript:alert(1),/media/a/4.jpg}', 'active', false, null),
      (${A.tenantId}, 'Sin fotos', null, 'office', 'sale', true, false, 100000000, null,
       'Medellín', 'Antioquia', null, null, 0, null, '{}', '{}', 'active', false, null),
      (${A.tenantId}, 'Inactiva', null, 'land', 'sale', true, false, 50000000, null,
       'Medellín', 'Antioquia', null, null, 0, null, '{}', '{/media/a/5.jpg}', 'inactive', false, null),
      (${B.tenantId}, 'De otro tenant', null, 'house', 'sale', true, false, 1000000, null,
       'Cali', 'Valle', null, null, 0, null, '{}', '{/media/b/1.jpg}', 'active', false, null)
    returning id, title`
  for (const r of rows) ids[r.title] = r.id
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await web.close()
})

describe('API pública del catálogo', () => {
  it('datos del tenant: solo columnas públicas y el contacto público de la inmobiliaria', async () => {
    const res = await getJson<PublicTenant>(`/public/catalog/${A.tenantSlug}`)
    expect(res.status).toBe(200)
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['contactChannel', 'contactPhone', 'logoUrl', 'name', 'publicSettings', 'slug'].sort(),
    )
    const tenant = publicTenantSchema.parse(res.body.data)
    expect(tenant.contactPhone).toBe('+573005550101')
    expect(tenant.contactChannel).toBe('whatsapp')
    expect(tenant.publicSettings.headline).toBe('Tu hogar en <Medellín>')
    const raw = JSON.stringify(res.body)
    for (const secret of ['no-debe-salir', 'PROMPT PRIVADO', A.tenantId, 'esencial', '@api-test']) {
      expect(raw).not.toContain(secret)
    }
    expect((await getJson(`/public/catalog/no-existe-${uniq()}`)).status).toBe(404)
  })

  it('listado: solo activas completas, sin columnas privadas; filtros, orden y facetas', async () => {
    const res = await getJson<PublicPropertyPage>(`/public/catalog/${A.tenantSlug}/properties`)
    expect(res.status).toBe(200)
    const page = publicPropertyPageSchema.parse(res.body.data)
    expect(page.total).toBe(3)
    expect(page.items.map((p) => p.title)).not.toContain('Sin fotos')
    expect(page.items.map((p) => p.title)).not.toContain('Inactiva')
    expect(page.items[0]?.title).toBe('Apto Laureles') // destacada primero
    const raw = JSON.stringify(res.body)
    for (const secret of [
      'Calle secreta',
      'Dueño Privado',
      'dueno@privado',
      'ownerId',
      'viewCount',
      'tenantId',
      'description',
    ]) {
      expect(raw).not.toContain(secret)
    }
    expect(page.facets).toEqual({
      cities: ['Envigado', 'Medellín'],
      zones: ['El Poblado', 'Laureles', 'Zúñiga'],
      strata: [4, 5, 6],
      amenities: ['gym', 'pool'],
      propertyTypes: ['apartment', 'house'],
    })
    const rent = await getJson<PublicPropertyPage>(
      `/public/catalog/${A.tenantSlug}/properties?operationType=rent&priceMax=4000000`,
    )
    expect(rent.body.data.items.map((p) => p.title)).toEqual(['Casa Envigado'])
    const amen = await getJson<PublicPropertyPage>(
      `/public/catalog/${A.tenantSlug}/properties?amenities=pool,gym`,
    )
    expect(amen.body.data.items.map((p) => p.title)).toEqual(['Apto Laureles'])
    const search = await getJson<PublicPropertyPage>(
      `/public/catalog/${A.tenantSlug}/properties?search=zuniga`,
    )
    expect(search.body.data.items.map((p) => p.title)).toEqual(['Casa Envigado'])
    const sorted = await getJson<PublicPropertyPage>(
      `/public/catalog/${A.tenantSlug}/properties?sort=price_desc&operationType=sale&pageSize=1&page=2`,
    )
    expect(sorted.body.data).toMatchObject({ total: 2, totalPages: 2 })
    expect(sorted.body.data.items.map((p) => p.title)).toEqual(['Apto Laureles'])
    const b = await getJson<PublicPropertyPage>(`/public/catalog/${B.tenantSlug}/properties`)
    expect(b.body.data.items.map((p) => p.title)).toEqual(['De otro tenant'])
  })

  it('detalle: activa → 200; inactiva, de otro tenant o id inválido → 404', async () => {
    const res = await getJson<PublicProperty>(
      `/public/catalog/${A.tenantSlug}/properties/${ids['Apto Laureles']}`,
    )
    expect(res.status).toBe(200)
    const p = publicPropertySchema.parse(res.body.data)
    expect(p.description).toBe('Luminoso y amplio')
    expect(JSON.stringify(res.body)).not.toContain('Calle secreta')
    const base = `/public/catalog/${A.tenantSlug}/properties`
    expect((await getJson(`${base}/${ids.Inactiva}`)).status).toBe(404)
    expect((await getJson(`${base}/${ids['De otro tenant']}`)).status).toBe(404)
    expect((await getJson(`${base}/no-es-uuid`)).status).toBe(400)
  })

  it('SEC-45: catálogo inexistente y propiedad inexistente dan el MISMO 404; page tiene tope', async () => {
    const ghostProp = await getJson(
      `/public/catalog/${A.tenantSlug}/properties/00000000-0000-4000-8000-000000000000`,
    )
    const ghostCatalog = await getJson(
      `/public/catalog/no-existe-${uniq()}/properties/${ids['Apto Laureles']}`,
    )
    expect(ghostProp.status).toBe(404)
    // Antes: «Catálogo no encontrado» frente a «Propiedad no encontrado».
    expect(ghostCatalog.body).toEqual(ghostProp.body)
    const base = `/public/catalog/${A.tenantSlug}/properties`
    expect((await getJson(`${base}?page=1000`)).status).toBe(200)
    expect((await getJson(`${base}?page=1001`)).status).toBe(400)
    expect((await getJson(`/public/portal/properties?page=99999999`)).status).toBe(400)
  })

  it('catálogo desactivado → 404 en todo', async () => {
    await t.admin`
      update public.tenants set public_settings = ${t.admin.json({ catalog_enabled: false, whatsapp_contact: '+573005550102' })}
      where id = ${B.tenantId}`
    expect((await getJson(`/public/catalog/${B.tenantSlug}`)).status).toBe(404)
    expect((await getJson(`/public/catalog/${B.tenantSlug}/properties`)).status).toBe(404)
    const view = await t.app.request(
      `/public/catalog/${B.tenantSlug}/properties/${ids['De otro tenant']}/view`,
      { method: 'POST', headers: { 'User-Agent': BROWSER_UA } },
    )
    expect(view.status).toBe(404)
  })

  it('contador de vistas (P-1): suma, una vez por IP en 10 min, 404 si no es pública', async () => {
    const url = `/public/catalog/${A.tenantSlug}/properties/${ids['Casa Envigado']}/view`
    const post = (ip: string, headers: Record<string, string> = {}) =>
      t.app.request(url, {
        method: 'POST',
        headers: { 'X-Forwarded-For': ip, 'User-Agent': BROWSER_UA, ...headers },
      })
    expect((await post('203.0.113.1')).status).toBe(204)
    expect((await post('203.0.113.1')).status).toBe(204) // misma IP: no suma
    expect((await post('203.0.113.2')).status).toBe(204)
    const [row] = await t.admin<{ view_count: number; last_viewed_at: Date | null }[]>`
      select view_count, last_viewed_at from public.properties where id = ${ids['Casa Envigado'] ?? ''}`
    expect(row?.view_count).toBe(2)
    expect(row?.last_viewed_at).not.toBeNull()
    const inactive = await t.app.request(
      `/public/catalog/${A.tenantSlug}/properties/${ids.Inactiva}/view`,
      { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.3', 'User-Agent': BROWSER_UA } },
    )
    expect(inactive.status).toBe(404)
    const cross = await t.app.request(
      `/public/catalog/${A.tenantSlug}/properties/${ids['De otro tenant']}/view`,
      { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.4', 'User-Agent': BROWSER_UA } },
    )
    expect(cross.status).toBe(404)
  })

  it('Bots, clientes sin navegador y el equipo con sesión del panel no suman visitas', async () => {
    const id = ids['Casa Envigado'] ?? ''
    const url = `/public/catalog/${A.tenantSlug}/properties/${id}/view`
    const count = async () => {
      const [row] = await t.admin<{ view_count: number }[]>`
        select view_count from public.properties where id = ${id}`
      return row?.view_count ?? 0
    }
    const before = await count()
    let ip = 10
    const post = (headers: Record<string, string>) =>
      t.app.request(url, {
        method: 'POST',
        headers: { 'X-Forwarded-For': `198.51.100.${ip++}`, ...headers },
      })
    for (const ua of [
      '',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0) Chrome/116',
      'facebookexternalhit/1.1',
      'WhatsApp/2.23.20.0 A',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/131.0 Safari/537.36',
      'curl/8.5.0',
      'python-requests/2.32',
    ]) {
      expect((await post({ 'User-Agent': ua })).status).toBe(204)
    }
    expect(await count()).toBe(before)
    // El equipo de A con su sesión del panel (misma cookie que envía el navegador): no suma.
    const team = await post({ 'User-Agent': BROWSER_UA, Cookie: A.client.cookie })
    expect(team.status).toBe(204)
    expect(await count()).toBe(before)
    // Una cookie inválida o la sesión de OTRA inmobiliaria sí son visitantes del portal.
    await post({ 'User-Agent': BROWSER_UA, Cookie: 'better-auth.session_token=basura' })
    await post({ 'User-Agent': BROWSER_UA, Cookie: B.client.cookie })
    // Un teléfono CUBOT no es un bot.
    await post({ 'User-Agent': 'Mozilla/5.0 (Linux; Android 12; CUBOT X50) Chrome/120 Mobile' })
    expect(await count()).toBe(before + 3)
  })
})

describe('SEO (/seo/p/*)', () => {
  it('catálogo: título, description, OG y JSON-LD Organization escapados', async () => {
    const res = await t.app.request(`/seo/p/${A.tenantSlug}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    const html = await res.text()
    expect(html).toContain('<title>Catálogo A')
    expect(html).toContain('Tu hogar en &lt;Medellín&gt;')
    expect(html).not.toContain('<Medellín>')
    expect(html).toContain(`<link rel="canonical" href="https://app.test/p/${A.tenantSlug}" />`)
    expect(html).toContain('<meta property="og:title"')
    expect(html).toContain('/assets/index-abc.js') // la SPA sigue intacta
    const ld = JSON.parse(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}',
    )
    // un solo bloque `@graph` con la inmobiliaria (RealEstateAgent), migas y lista.
    const agent = (ld['@graph'] as Record<string, unknown>[]).find(
      (n) => n['@type'] === 'RealEstateAgent',
    )
    expect(agent).toMatchObject({ telephone: '+573005550101' })
    const list = await t.app.request(`/seo/p/${A.tenantSlug}/propiedades`)
    expect(list.status).toBe(200)
  })

  it('inmueble: RealEstateListing; intento de XSS en el título queda escapado', async () => {
    const res = await t.app.request(`/seo/p/${A.tenantSlug}/propiedades/${ids[XSS_TITLE]}`)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).not.toContain('<script>alert("xss")</script>')
    expect(html).not.toContain('</title><script>')
    expect(html).toContain(
      'Casa &lt;/title&gt;&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; bonita',
    )
    expect(html).not.toContain('javascript:alert')
    expect(html.match(/<title>/g)).toHaveLength(1)
    const ldText = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
    expect(ldText).not.toContain('</')
    const ld = JSON.parse(ldText)
    const listing = (ld['@graph'] as Record<string, unknown>[]).find(
      (n) => n['@type'] === 'RealEstateListing',
    )
    expect(listing).toMatchObject({
      name: `${XSS_TITLE} en venta en Medellín`,
      image: ['https://app.test/media/a/4.jpg'],
      offers: {
        price: 900000000,
        priceCurrency: 'COP',
        itemOffered: { '@type': 'SingleFamilyResidence' },
      },
    })
    // Sin dirección: la del inmueble no es pública (ubicación aproximada o vacía).
    expect(ldText).not.toContain('streetAddress')
    expect(html).toContain('<meta property="og:image" content="https://app.test/media/a/4.jpg" />')
  })

  it('inexistente → 404 con noindex; index.html se cachea; sin WEB_INTERNAL_URL → 503', async () => {
    const before = web.calls.length
    for (const path of [
      `/seo/p/no-existe-${uniq()}`,
      `/seo/p/${A.tenantSlug}/propiedades/${ids.Inactiva}`,
      `/seo/p/${A.tenantSlug}/propiedades/xyz`,
    ]) {
      const res = await t.app.request(path)
      expect(res.status).toBe(404)
      expect(await res.text()).toContain('<meta name="robots" content="noindex" />')
    }
    expect(web.calls.length).toBe(before) // ya estaba en caché (60 s)
    const plain = await buildIntApp()
    try {
      expect((await plain.app.request(`/seo/p/${A.tenantSlug}`)).status).toBe(503)
    } finally {
      await plain.close()
    }
  })
})
