import { describe, expect, it } from 'vitest'
import { SITE } from '../../../../packages/contracts/src/site'
import { composeDocument, PRERENDER_ROUTES } from '../../build-plugins/prerender'
import { jsonLdText, routeHead, routeJsonLd, setMeta } from '../../build-plugins/seo-head'
import {
  PARTNER_DESCRIPTION,
  PARTNER_TITLE,
  PORTAL_DESCRIPTION,
  PORTAL_TITLE,
} from '../../src/features/portal/seo'
import {
  NOTICE_DESCRIPTION,
  NOTICE_TITLE,
  PRIVACY_DESCRIPTION,
  PRIVACY_TITLE,
  TERMS_DESCRIPTION,
  TERMS_TITLE,
  TRANSMISSION_DESCRIPTION,
  TRANSMISSION_TITLE,
} from '../../src/features/public/legal-seo'

/*
 * JSON-LD, Open Graph/Twitter, hreflang y verificación de Google de las páginas
 * pre-renderizadas, y títulos/descripciones (únicos y del largo que muestran los buscadores).
 */

const BASE = 'https://arm.example.com'
const SHELL = `<!doctype html>
<html lang="es-CO">
  <head>
    <meta name="description" content="Por defecto" />
    <meta property="og:title" content="Genérico" />
    <meta property="og:description" content="Genérico" />
    <title>Por defecto</title>
  </head>
  <body><div id="root"></div></body>
</html>`

type Node = Record<string, unknown>
const graph = (ld: Record<string, unknown> | null) => (ld?.['@graph'] ?? []) as Node[]
const byType = (nodes: Node[], type: string) =>
  nodes.find((n) => (Array.isArray(n['@type']) ? n['@type'] : [n['@type']]).includes(type))

describe('JSON-LD de las páginas', () => {
  it('inicio: RealEstateAgent completo (contacto, horario, redes) y WebSite con buscador', () => {
    const ld = routeJsonLd('/', BASE, { title: PORTAL_TITLE, description: PORTAL_DESCRIPTION })
    expect(ld?.['@context']).toBe('https://schema.org')
    const nodes = graph(ld)
    const org = byType(nodes, 'RealEstateAgent')
    expect(org).toMatchObject({
      '@id': `${BASE}/#organizacion`,
      name: 'Bizzgrowth ARM',
      url: `${BASE}/`,
      logo: `${BASE}/brand/arm-logo-color.svg`,
      telephone: SITE.phone.e164,
      // Portal nacional: sin ciudades de inmuebles quemadas (la API pasa las de los datos).
      areaServed: { '@type': 'Country', name: SITE.countryName },
    })
    // Sin dirección exacta inventada.
    expect(JSON.stringify(org)).not.toContain('streetAddress')
    const contact = org?.contactPoint as Node[]
    expect(contact[0]).toMatchObject({
      telephone: SITE.whatsapp.e164,
      url: `https://wa.me/${SITE.whatsapp.e164.slice(1)}`,
    })
    const site = byType(nodes, 'WebSite')
    expect(site).toMatchObject({
      url: `${BASE}/`,
      publisher: { '@id': `${BASE}/#organizacion` },
      potentialAction: {
        '@type': 'SearchAction',
        target: { urlTemplate: `${BASE}/?q={search_term_string}` },
        'query-input': 'required name=search_term_string',
      },
    })
  })

  it('resto de páginas: WebPage con migas', () => {
    const terms = graph(routeJsonLd('/terms', BASE, { title: TERMS_TITLE }))
    expect(byType(terms, 'BreadcrumbList')).toMatchObject({
      itemListElement: [{ name: 'Inicio' }, { name: 'Términos y condiciones' }],
    })
  })

  it('el JSON no puede cerrar la etiqueta <script>', () => {
    const text = jsonLdText({ name: '</script><script>alert(1)</script>&' })
    expect(text).not.toMatch(/[<>&]/)
    expect(JSON.parse(text)).toEqual({ name: '</script><script>alert(1)</script>&' })
  })
})

describe('<head> de cada página', () => {
  it('JSON-LD, hreflang es-CO, og:url, OG/Twitter propios y sin verificación de Google si no hay código', () => {
    const html = composeDocument(SHELL, {
      url: '/',
      html: '<main>Portal</main>',
      title: PORTAL_TITLE,
      description: PORTAL_DESCRIPTION,
      css: [],
      js: [],
      canonical: `${BASE}/`,
      jsonLd: routeJsonLd('/', BASE, { title: PORTAL_TITLE }),
      head: routeHead('/'),
    })
    const head = html.slice(0, html.indexOf('</head>'))
    expect(head).toContain(`<link rel="alternate" hreflang="es-co" href="${BASE}/">`)
    expect(head).toContain(`<link rel="alternate" hreflang="x-default" href="${BASE}/">`)
    expect(head).toContain(`<meta property="og:url" content="${BASE}/">`)
    // Sin código de verificación configurado no se emite la etiqueta.
    expect(head).not.toContain('google-site-verification')
    expect(head.match(/property="og:title"/g)).toHaveLength(1)
    expect(head).toContain('<meta property="og:title" content="Bizzgrowth ARM · ')
    expect(head).toContain('<meta name="twitter:title" content="Bizzgrowth ARM · ')
    expect(head).toContain('<meta name="twitter:description" content="')
    expect(head).not.toContain('Genérico')
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(head)?.[1]
    expect(byType(graph(JSON.parse(ld ?? '{}')), 'RealEstateAgent')).toBeTruthy()
  })

  it('la verificación por <meta> no se emite en otras rutas ni sin código', () => {
    expect(routeHead('/terms')).toEqual([])
    expect(routeHead('/')).toEqual([])
    expect(setMeta(SHELL, 'name', 'twitter:title', 'A & B')).toContain(
      '<meta name="twitter:title" content="A &amp; B" />',
    )
  })
})

describe('títulos y descripciones', () => {
  const pages = [
    [PORTAL_TITLE, PORTAL_DESCRIPTION],
    [PARTNER_TITLE, PARTNER_DESCRIPTION],
    [TERMS_TITLE, TERMS_DESCRIPTION],
    [PRIVACY_TITLE, PRIVACY_DESCRIPTION],
    [NOTICE_TITLE, NOTICE_DESCRIPTION],
    [TRANSMISSION_TITLE, TRANSMISSION_DESCRIPTION],
  ] as const

  it('únicos entre páginas, con la marca y descripciones de 140 a 160 caracteres', () => {
    expect(new Set(pages.map(([t]) => t)).size).toBe(pages.length)
    expect(new Set(pages.map(([, d]) => d)).size).toBe(pages.length)
    for (const [title, description] of pages) {
      expect(title, title).toContain('Bizzgrowth ARM')
      expect(description.length, description).toBeGreaterThanOrEqual(140)
      expect(description.length, description).toBeLessThanOrEqual(160)
    }
    // El inicio: marca primero; portal nacional (las ciudades las pone la API desde los datos).
    expect(PORTAL_TITLE).toBe('Bizzgrowth ARM · Inmuebles en venta y arriendo en Colombia')
  })

  it('las rutas indexables del pre-render incluyen el portal, la solicitud y los legales', () => {
    const indexable = PRERENDER_ROUTES.filter((r) => !r.shell && !r.noindex).map((r) => r.url)
    for (const url of [
      '/',
      '/publica-con-nosotros',
      '/terms',
      '/privacy',
      '/aviso-de-privacidad',
      '/transmision-de-datos',
    ]) {
      expect(indexable).toContain(url)
    }
  })
})
