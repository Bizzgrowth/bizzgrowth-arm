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

/*
 * documento del inicio y de las búsquedas indexables (`GET /seo/inicio`), sitemap con las
 * búsquedas y archivo de clave de IndexNow, contra la base real (rol app_public). La ciudad de
 * prueba es única: sus búsquedas solo dependen de los inmuebles que inserta este archivo.
 */

const PORTAL = `<!doctype html>
<html lang="es-CO">
  <head>
    <meta name="description" content="Respaldo" />
    <meta name="google-site-verification" content="verificacion" />
    <link rel="canonical" href="https://app.test/">
    <script type="application/ld+json">{"estatico":true}</script>
    <title>Respaldo</title>
  </head>
  <body><div id="root" data-prerender="/"><h1 id="portal-titulo" class="x">¿Dónde quieres vivir?</h1></div></body>
</html>`

const KEY = '0123456789abcdef0123456789abcdef'
let web: HttpMock
let t: IntApp
const CITY = `Ciudad ${uniq()}`

const ldOf = (html: string) =>
  JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}')[
    '@graph'
  ] as Record<string, unknown>[]

beforeAll(async () => {
  web = await startHttpMock({
    'GET /portal.html': () => ({ text: PORTAL, contentType: 'text/html' }),
  })
  t = await buildIntApp({
    WEB_INTERNAL_URL: `${web.url}/index.html`,
    PUBLIC_APP_URL: 'https://app.test',
    BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN,
    INDEXNOW_KEY: KEY,
  })
  const A = await registerTenant(t.app, `SEO ${uniq()}`)
  await t.admin`
    update public.tenants
       set public_settings = ${t.admin.json({ show_prices: true, whatsapp_contact: '+573005550101' })}
     where id = ${A.tenantId}`
  for (const i of [1, 2, 3]) {
    await t.admin`
      insert into public.properties
        (tenant_id, title, property_type, operation_type, is_for_sale, is_for_rent, price,
         city, state, total_area, images, status)
      values (${A.tenantId}, ${`Apartamento ${i}0${i}`}, 'apartment', 'sale', true, false,
              ${300000000 + i}, ${CITY}, 'Cundinamarca', ${70 + i}, ${`{/media/s/${i}.jpg}`}, 'active')`
  }
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await web.close()
})

const page = async (qs = '') => {
  const res = await t.app.request(`/seo/inicio${qs}`)
  return { status: res.status, html: await res.text() }
}

describe('documento del inicio (/seo/inicio)', () => {
  it('inicio: título nacional desde el inventario, JSON-LD de la marca, sitio e ItemList', async () => {
    const { status, html } = await page()
    expect(status).toBe(200)
    expect(html).toMatch(/<title>Bizzgrowth ARM · .+ en Colombia<\/title>/)
    expect(html).not.toContain('Respaldo')
    expect(html).not.toContain('"estatico"')
    expect(html.match(/application\/ld\+json/g)).toHaveLength(1)
    // La verificación de Google del build se conserva.
    expect(html).toContain('google-site-verification')
    expect(html).toContain('<link rel="canonical" href="https://app.test/" />')
    const graph = ldOf(html)
    const org = graph.find((n) => Array.isArray(n['@type']))
    expect(org).toMatchObject({ name: 'Bizzgrowth ARM' })
    expect(org?.areaServed).toContainEqual({ '@type': 'City', name: CITY })
    expect(graph.map((n) => n['@type'])).toEqual(
      expect.arrayContaining(['WebSite', 'CollectionPage', 'ItemList']),
    )
    // El H1 del diseño no se toca en el inicio.
    expect(html).toContain('>¿Dónde quieres vivir?</h1>')
  })

  it('búsqueda indexable: título, H1, canonical e ItemList; la ciudad sola apunta a ella', async () => {
    const qs = `?${new URLSearchParams({ operationType: 'sale', propertyType: 'apartment', city: CITY })}`
    const { html } = await page(qs)
    const heading = `Apartamentos en venta en ${CITY}`
    expect(html).toContain(`<title>${heading} · Bizzgrowth ARM</title>`)
    expect(html).toContain(`data-ssr-default="¿Dónde quieres vivir?">${heading}</h1>`)
    const canonical = `https://app.test/${qs.replaceAll('&', '&amp;')}`
    expect(html).toContain(`<link rel="canonical" href="${canonical}" />`)
    const list = ldOf(html).find((n) => n['@type'] === 'ItemList')
    expect(list).toMatchObject({ numberOfItems: 3 })
    expect(html).toMatch(/<meta name="description" content="3 apartamentos en venta en /)
    // `/?city=…` muestra la misma lista: mismo canonical (una sola URL indexada).
    const city = await page(`?${new URLSearchParams({ city: CITY.toUpperCase() })}`)
    expect(city.html).toContain(`<link rel="canonical" href="${canonical}" />`)
  })

  it('filtros sin página propia: noindex, follow y sin canonical', async () => {
    for (const qs of [
      '?q=piscina',
      `?city=${encodeURIComponent(CITY)}&bedroomsMin=9`,
      '?city=NoExiste',
    ]) {
      const { html } = await page(qs)
      expect(html, qs).toContain('<meta name="robots" content="noindex, follow" />')
      expect(html, qs).not.toContain('rel="canonical"')
    }
  })

  it('sitemap: la búsqueda de la ciudad, con su lastmod', async () => {
    const res = await t.app.request('/seo/sitemap.xml')
    const xml = await res.text()
    const loc = `https://app.test/?operationType=sale&amp;propertyType=apartment&amp;city=${encodeURIComponent(CITY).replaceAll('%20', '+')}`
    expect(xml).toMatch(
      new RegExp(
        `<loc>${loc.replace(/[.?+]/g, '\\$&')}</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`,
      ),
    )
    expect(xml).toContain('xmlns:image=')
  })
})

describe('IndexNow: archivo de clave', () => {
  it('la clave configurada en /<clave>.txt; cualquier otra, el 404 genérico', async () => {
    const ok = await t.app.request(`/seo/indexnow/${KEY}.txt`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toContain('text/plain')
    expect(await ok.text()).toBe(KEY)
    const other = await t.app.request(`/seo/indexnow/${'f'.repeat(32)}.txt`)
    expect(other.status).toBe(404)
    expect(await other.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    })
  })
})
