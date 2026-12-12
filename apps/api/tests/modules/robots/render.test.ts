import { readFileSync } from 'node:fs'
import path from 'node:path'
import { LEGAL_DOCUMENTS } from '@inmobiliaria/contracts/legal'
import { describe, expect, it } from 'vitest'
import { landingPages } from '../../../src/modules/public/seo-landing'
import { allItems, type CatalogEntry } from '../../../src/modules/robots/inventory'
import { renderLlms } from '../../../src/modules/robots/llms'
import {
  ALLOWED_AI_AGENTS,
  BLOCKED_CRAWLERS,
  renderRobots,
  renderSitemap,
} from '../../../src/modules/robots/service'

/*
 * sitemap con `lastmod` real e imágenes, búsquedas indexables; llms.txt desde los datos;
 * robots.txt con la política de agentes de IA. Funciones puras (el int test cubre la base).
 */

const BASE = 'https://arm.example.com'
const catalogs: CatalogEntry[] = [
  {
    slug: 'inmo',
    name: 'Inmo [Uno]',
    properties: [1, 2, 3].map((i) => ({
      id: `00000000-0000-4000-8000-00000000000${i}`,
      title: `Apartamento ${i}0${i} · Ciudad A`,
      propertyType: 'apartment' as const,
      operationType: 'sale' as const,
      isForSale: true,
      isForRent: false,
      city: 'Ciudad A',
      zone: i === 1 ? 'Centro' : null,
      price: i === 3 ? null : 300_000_000 * i,
      currency: 'COP',
      area: 70 + i,
      images: [`/media/t/properties/p${i}/a.webp`, 'https://cdn.test/b.webp', 'javascript:x'],
      updatedAt: new Date(Date.UTC(2026, 10, 10 + i)),
    })),
  },
]
catalogs[0]?.properties.reverse()

describe('sitemap.xml', () => {
  const items = allItems(catalogs)
  const xml = renderSitemap(BASE, catalogs, landingPages(items))

  it('imágenes de cada inmueble (absolutas, sin URL peligrosas) y espacio de nombres', () => {
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"')
    expect(xml).toContain(
      `<loc>${BASE}/p/inmo/propiedades/00000000-0000-4000-8000-000000000001</loc><lastmod>2026-11-11</lastmod><image:image><image:loc>${BASE}/media/t/properties/p1/a.webp</image:loc></image:image><image:image><image:loc>https://cdn.test/b.webp</image:loc></image:image></url>`,
    )
    expect(xml).not.toContain('javascript:')
  })

  it('lastmod real: inicio = último cambio del inventario; legales y páginas = su fecha', () => {
    expect(xml).toContain(`<loc>${BASE}/</loc><lastmod>2026-11-13</lastmod>`)
    // La fecha de cada documento legal sale de su versión vigente.
    expect(xml).toContain(
      `<loc>${BASE}/terms</loc><lastmod>${LEGAL_DOCUMENTS.terms.updatedAt}</lastmod>`,
    )
    expect(xml).toContain(
      `<loc>${BASE}/privacy</loc><lastmod>${LEGAL_DOCUMENTS.privacy.updatedAt}</lastmod>`,
    )
    expect(xml).toMatch(
      new RegExp(`<loc>${BASE}/publica-con-nosotros</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`),
    )
    // con UNA sola inmobiliaria publicando, su catálogo repite el portal y no se lista.
    expect(xml).not.toContain(`<loc>${BASE}/p/inmo</loc>`)
  })

  it('búsquedas indexables con su query escapada en XML', () => {
    expect(xml).toContain(
      `<loc>${BASE}/?operationType=sale&amp;propertyType=apartment&amp;city=Ciudad+A</loc><lastmod>2026-11-13</lastmod>`,
    )
  })
})

describe('llms.txt', () => {
  it('quién es la marca, cómo agendar, ciudades y fichas desde los datos; sin correos', () => {
    const items = allItems(catalogs)
    const md = renderLlms(BASE, catalogs, items, landingPages(items)).replace(/\u00a0/g, ' ')
    expect(md.startsWith('# Bizzgrowth ARM\n')).toBe(true)
    expect(md).toContain('lunes a sábado de 9:00 a 16:00')
    expect(md).toContain('https://wa.me/573000000002')
    expect(md).toContain('3 inmuebles publicados en 1 ciudad: Ciudad A (3).')
    expect(md).toContain(
      `- [Apartamentos en venta en Ciudad A](${BASE}/?operationType=sale&propertyType=apartment&city=Ciudad+A): 3 inmuebles`,
    )
    expect(md).toContain(
      `- [Apartamento 101 · Ciudad A](${BASE}/p/inmo/propiedades/00000000-0000-4000-8000-000000000001): apartamento en venta · Centro, Ciudad A · 71 m² · $ 300.000.000 · publica Inmo Uno`,
    )
    // Precio oculto: no aparece.
    expect(md).toMatch(
      /Apartamento 303 · Ciudad A\]\([^)]+\): apartamento en venta · Ciudad A · 73 m² · publica/,
    )
    expect(md).not.toMatch(/[\w.-]+@[\w-]+\.\w+/)
  })
})

describe('robots.txt', () => {
  it('política de agentes: los identificados se nombran; el rastreo masivo, cerrado', () => {
    const txt = renderRobots(BASE)
    for (const ua of ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Applebot']) {
      expect(ALLOWED_AI_AGENTS).toContain(ua)
      expect(txt).toContain(ua)
    }
    expect(BLOCKED_CRAWLERS).toContain('CCBot')
    expect(txt).toMatch(/User-agent: CCBot\n(?:User-agent: .+\n)*Disallow: \/\n/)
    expect(txt).toContain(`# Resumen del sitio para agentes de IA: ${BASE}/llms.txt`)
  })

  it('el respaldo estático de la web (API caída) tiene las mismas reglas', () => {
    const rules = (t: string) =>
      t.split('\n').filter((l) => l.trim() && !l.startsWith('#') && !l.startsWith('Sitemap:'))
    const file = readFileSync(
      path.resolve(import.meta.dirname, '../../../../web/public/robots.txt'),
      'utf8',
    )
    expect(rules(file)).toEqual(rules(renderRobots(BASE)))
    for (const ua of ALLOWED_AI_AGENTS) expect(file).toContain(ua)
  })
})
