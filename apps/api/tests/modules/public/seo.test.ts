import { publicSettingsSchema } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  absoluteUrl,
  clip,
  escapeHtml,
  injectMeta,
  jsonForScript,
} from '../../../src/modules/public/seo'
import { tenantMeta } from '../../../src/modules/public/seo-meta'

const INDEX = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="description" content="Genérica" />
    <title>Bizzgrowth ARM</title>
  </head>
  <body><div id="root"></div></body>
</html>`

const XSS = `"><script>alert('x')</script>`

describe('escapado', () => {
  it('escapeHtml y jsonForScript neutralizan cierres de etiqueta', () => {
    expect(escapeHtml(XSS)).toBe('&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;')
    const json = jsonForScript({ name: '</script><script>alert(1)</script>&' })
    expect(json).not.toContain('</script>')
    expect(json).not.toContain('<')
    expect(JSON.parse(json)).toEqual({ name: '</script><script>alert(1)</script>&' })
  })

  it('absoluteUrl solo acepta http(s); clip recorta sin cortar palabras', () => {
    expect(absoluteUrl('/media/a.jpg', 'https://app.test')).toBe('https://app.test/media/a.jpg')
    expect(absoluteUrl('javascript:alert(1)', 'https://app.test')).toBeNull()
    expect(absoluteUrl('data:image/png;base64,xx', 'https://app.test')).toBeNull()
    expect(clip('uno dos tres cuatro cinco', 16)).toBe('uno dos tres…')
    expect(clip('  a\n b ', 10)).toBe('a b')
  })
})

describe('injectMeta', () => {
  it('reemplaza título y description e inserta OG/Twitter/JSON-LD escapados', () => {
    const meta = tenantMeta(
      {
        id: '00000000-0000-4000-8000-000000000001',
        name: `Inmo ${XSS}`,
        slug: 'inmo',
        logoUrl: '/media/logo.png',
        contactPhone: '+573001234567',
        publicSettings: publicSettingsSchema.parse({ headline: XSS, city: 'Medellín' }),
      },
      'https://app.test',
    )
    const html = injectMeta(INDEX, meta)
    expect(html).not.toContain("<script>alert('x')")
    expect(html.match(/<title>/g)).toHaveLength(1)
    expect(html).toContain('<title>Inmo &quot;&gt;&lt;script&gt;')
    expect(html.match(/name="description"/g)).toHaveLength(1)
    expect(html).not.toContain('Genérica')
    expect(html).toContain('<link rel="canonical" href="https://app.test/p/inmo" />')
    expect(html).toContain('<meta property="og:image" content="https://app.test/media/logo.png" />')
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />')
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
    const graph = JSON.parse(ld)['@graph'] as Record<string, unknown>[]
    expect(graph.find((n) => n['@type'] === 'RealEstateAgent')).toMatchObject({
      telephone: '+573001234567',
    })
    // hreflang es-CO y og:url con el canonical.
    expect(html).toContain(
      '<link rel="alternate" hreflang="es-co" href="https://app.test/p/inmo" />',
    )
    expect(html).toContain('<meta property="og:url" content="https://app.test/p/inmo" />')
    // Todo lo inyectado queda dentro de <head>.
    expect(html.indexOf('application/ld+json')).toBeLessThan(html.indexOf('</head>'))
  })
})
