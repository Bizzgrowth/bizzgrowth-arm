import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildIntApp, Client, type IntApp } from '../../support/int-app'

/*
 * robots.txt, sitemap.xml y llms.txt: solo lo público y nada sensible.
 * Datos del seed: catálogos `andina-propiedades` y `caribe-hogar` activos.
 */
let t: IntApp
const BASE = 'http://localhost:5180'

beforeAll(async () => {
  t = await buildIntApp()
})
afterAll(async () => {
  await t.close()
})

const get = (path: string) => new Client(t.app).get<string>(path)

describe('robots y agentes', () => {
  it('robots.txt: lista blanca (todo cerrado salvo lo público) y apunta al sitemap', async () => {
    const res = await get('/seo/robots.txt')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/plain')
    expect(res.headers.get('x-robots-tag')).toBeNull()
    const txt = String(res.body)
    const lines = txt.split('\n')
    // una sola regla de cierre para todos; el resto son `Allow` de lo público. un
    // segundo grupo cierra el rastreo masivo (CCBot y similares).
    const general = lines.slice(0, lines.indexOf(''))
    expect(general.filter((l) => l.startsWith('Disallow:'))).toEqual(['Disallow: /'])
    expect(txt).toMatch(/User-agent: CCBot\n(?:User-agent: .+\n)*Disallow: \/\n/)
    for (const line of [
      'Allow: /$',
      // El portal con filtros en la URL (`/?city=…`).
      'Allow: /?',
      'Allow: /p/',
      'Allow: /terms',
      'Allow: /privacy',
      'Allow: /aviso-de-privacidad',
      'Allow: /transmision-de-datos',
      'Allow: /publica-con-nosotros',
      // página de Bizzgrowth ARM.
      // Lo que un buscador necesita para pintar las páginas públicas.
      'Allow: /assets/',
      'Allow: /img/',
      'Allow: /media/*/properties/',
      // Google renderiza el portal con los datos de la API pública (solo lectura).
      'Allow: /api/public/portal/',
      'Allow: /api/public/catalog/',
      'Allow: /sitemap.xml',
    ]) {
      expect(lines, line).toContain(line)
    }
    expect(txt).toContain(`Sitemap: ${BASE}/sitemap.xml`)
  })

  it('robots.txt no sirve de mapa: no nombra rutas del panel, del acceso ni de la API ', async () => {
    const full = String((await get('/seo/robots.txt')).body)
    // la ÚNICA mención de la API es su parte pública de solo lectura (la que el navegador ya
    // usa para pintar el portal y Google necesita al renderizarlo); nada más de /api.
    const apiLines = full.split('\n').filter((l) => l.includes('/api'))
    expect(apiLines).toEqual(['Allow: /api/public/portal/', 'Allow: /api/public/catalog/'])
    const txt = full
      .split('\n')
      .filter((l) => !apiLines.includes(l))
      .join('\n')
    for (const word of [
      '/api',
      '/auth',
      '/v1',
      '/internal',
      '/platform',
      '/webhooks',
      '/dashboard',
      '/settings',
      '/leads',
      '/owners',
      '/monitor',
      '/billing',
      '/login',
      '/reset-password',
      '/register',
      '/inmobiliarias',
      '/health',
      'admin',
    ]) {
      expect(txt, word).not.toContain(word)
    }
    // Lo privado de /media queda cerrado por la regla general (solo se abren fotos y logos).
    expect(txt).not.toMatch(/Allow: \/media\/$/m)
  })

  it('security.txt (RFC 9116): sin contacto configurado no existe (404 genérico)', async () => {
    const res = await get('/seo/security.txt')
    expect(res.status).toBe(404)
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    })
  })

  it('security.txt: contacto genérico, vigencia de menos de un año y URL canónica', async () => {
    const withContact = await buildIntApp({ SECURITY_CONTACT: 'mailto:seguridad@ejemplo.test' })
    try {
      const res = await new Client(withContact.app).get<string>('/seo/security.txt')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/plain')
      const txt = String(res.body)
      expect(txt).toContain('Contact: mailto:seguridad@ejemplo.test\n')
      expect(txt).toContain(`Canonical: ${BASE}/.well-known/security.txt\n`)
      expect(txt).toContain('Preferred-Languages: es, en\n')
      const expires = /^Expires: (\d{4}-\d{2}-\d{2}T00:00:00Z)$/m.exec(txt)?.[1]
      const days = (new Date(expires ?? 0).getTime() - Date.now()) / 86_400_000
      expect(days).toBeGreaterThan(170)
      expect(days).toBeLessThan(365)
    } finally {
      await withContact.close()
    }
  })

  it('sitemap.xml: portal, catálogos activos y sus inmuebles; sin datos privados', async () => {
    const res = await get('/seo/sitemap.xml')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/xml')
    expect(res.headers.get('cache-control')).toBe('public, max-age=30')
    const xml = String(res.body)
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(xml).toContain(`<loc>${BASE}/</loc>`)
    expect(xml).toContain(`<loc>${BASE}/publica-con-nosotros</loc>`)
    expect(xml).not.toContain(`<loc>${BASE}/nosotros</loc>`)
    // documentos legales públicos.
    expect(xml).toContain(`<loc>${BASE}/aviso-de-privacidad</loc>`)
    expect(xml).toContain(`<loc>${BASE}/transmision-de-datos</loc>`)
    expect(xml).toContain(`<loc>${BASE}/p/andina-propiedades</loc>`)
    expect(xml).toMatch(
      new RegExp(
        `<loc>${BASE}/p/andina-propiedades/propiedades/[0-9a-f-]{36}</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`,
      ),
    )
    // Sin correos, teléfonos, rutas del panel ni ids de tenant.
    expect(xml).not.toContain('@')
    expect(xml).not.toMatch(/\+57\d{6,}/)
    expect(xml).not.toMatch(/\/(dashboard|settings|leads|api)\b/)
    const [tenant] = await t.admin`select id from public.tenants where slug = 'andina-propiedades'`
    expect(xml).not.toContain(String(tenant?.id))
    // Solo inmuebles activos de catálogos activos (la vista pública ya filtra).
    const inactive = await t.admin`
      select p.id from public.properties p join public.tenants tn on tn.id = p.tenant_id
      where tn.slug = 'andina-propiedades' and p.status <> 'active'`
    expect(inactive.length).toBeGreaterThan(0)
    for (const row of inactive) expect(xml).not.toContain(String(row.id))
  })

  it('llms.txt: describe solo lo público y enlaza catálogos y sitemap', async () => {
    const res = await get('/seo/llms.txt')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/markdown')
    const md = String(res.body)
    expect(md.startsWith('# Bizzgrowth ARM\n')).toBe(true)
    expect(md).toContain(`(${BASE}/p/andina-propiedades)`)
    expect(md).toContain(`${BASE}/sitemap.xml`)
    // Sin correos (la cuenta de Instagram de la marca sí lleva «@»).
    expect(md).not.toMatch(/[\w.-]+@[\w-]+\.\w+/)
    // fichas e inventario desde los datos.
    expect(md).toMatch(new RegExp(`\\(${BASE}/p/andina-propiedades/propiedades/[0-9a-f-]{36}\\)`))
    // Portal de inmuebles, sin planes, suscripciones ni registro.
    expect(md).toMatch(/venta y arriendo/)
    expect(md).not.toMatch(/plan|suscrip|registr|precio de suscrip/i)
    expect(md).toContain(`(${BASE}/publica-con-nosotros)`)
  })

  it('un catálogo desactivado no aparece (nueva instancia: sin caché)', async () => {
    await t.su`update public.tenants set public_settings = public_settings || '{"catalog_enabled": false}'::jsonb where slug = 'caribe-hogar'`
    const fresh = await buildIntApp()
    try {
      const xml = String((await new Client(fresh.app).get<string>('/seo/sitemap.xml')).body)
      expect(xml).not.toContain('/p/caribe-hogar')
      expect(xml).toContain('/p/andina-propiedades')
    } finally {
      await t.su`update public.tenants set public_settings = public_settings || '{"catalog_enabled": true}'::jsonb where slug = 'caribe-hogar'`
      await fresh.close()
    }
  })
})
