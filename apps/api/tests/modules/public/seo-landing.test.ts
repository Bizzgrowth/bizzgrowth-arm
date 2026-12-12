import type { OperationType, PropertyType } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { injectMeta } from '../../../src/modules/public/seo'
import { homeMeta, landingMeta, replaceHeading } from '../../../src/modules/public/seo-home'
import {
  fitSentences,
  homeSummary,
  LANDING_MIN_LISTINGS,
  type LandingItem,
  landingDescription,
  landingPages,
  matchLanding,
} from '../../../src/modules/public/seo-landing'

/*
 * páginas de búsqueda indexables, generadas SOLO desde el inventario (sin ciudades fijas):
 * nada vacío, casi vacío ni duplicado; el inicio con los tipos, operaciones y ciudades reales.
 */

const BASE = 'https://arm.example.com'
let n = 0
const item = (
  city: string,
  propertyType: PropertyType = 'apartment',
  operationType: OperationType = 'sale',
  over: Partial<LandingItem> = {},
): LandingItem => {
  n++
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title: `Inmueble ${n}`,
    propertyType,
    operationType,
    isForSale: operationType === 'sale',
    isForRent: operationType === 'rent',
    city,
    zone: null,
    price: 300_000_000 + n * 1_000_000,
    currency: 'COP',
    area: 50 + n,
    images: [`/media/x/${n}.webp`],
    updatedAt: new Date(Date.UTC(2026, 10, n)),
    slug: 'inmo',
    tenantName: 'Inmo',
    ...over,
  }
}
const many = (count: number, ...args: Parameters<typeof item>) =>
  Array.from({ length: count }, () => item(...args))

const params = (qs: string) => new URLSearchParams(qs)

describe('páginas de búsqueda (landingPages)', () => {
  it('un solo grupo (como hoy): solo la búsqueda concreta, con su URL del portal', () => {
    const items = many(7, 'Ciudad A')
    const pages = landingPages(items)
    expect(pages.map((p) => p.path)).toEqual([
      '/?operationType=sale&propertyType=apartment&city=Ciudad+A',
    ])
    expect(pages[0]).toMatchObject({
      heading: 'Apartamentos en venta en Ciudad A',
      title: 'Apartamentos en venta en Ciudad A · Bizzgrowth ARM',
      count: 7,
    })
  })

  it('escalan con el inventario: por ciudad y por tipo en el país solo si muestran más', () => {
    const items = [
      ...many(4, 'Bogotá'),
      ...many(3, 'Bogotá', 'house', 'rent'),
      ...many(5, 'Medellín'),
      ...many(2, 'Cali'),
    ]
    const paths = landingPages(items).map((p) => p.path)
    // Ciudad con dos grupos → su página general.
    expect(paths).toContain('/?city=Bogot%C3%A1')
    // Apartamentos en venta en el país (9 > 5 de la mayor ciudad).
    expect(paths).toContain('/?operationType=sale&propertyType=apartment')
    expect(paths).toContain('/?operationType=sale&propertyType=apartment&city=Bogot%C3%A1')
    expect(paths).toContain('/?operationType=rent&propertyType=house&city=Bogot%C3%A1')
    // Medellín: un solo grupo = misma lista que su búsqueda concreta (no se duplica).
    expect(paths).not.toContain('/?city=Medell%C3%ADn')
    // Cali: menos de LANDING_MIN_LISTINGS → nada.
    expect(LANDING_MIN_LISTINGS).toBe(3)
    expect(paths.some((p) => p.includes('Cali'))).toBe(false)
    const bogota = landingPages(items).find((p) => p.path === '/?city=Bogot%C3%A1')
    expect(bogota?.heading).toBe('Inmuebles en venta y arriendo en Bogotá')
  })

  it('matchLanding: tildes y mayúsculas; misma lista = canonical de la concreta; resto null', () => {
    const items = many(7, 'Bogotá')
    const pages = landingPages(items)
    const leaf = pages[0]
    expect(
      matchLanding(params('operationType=sale&propertyType=apartment&city=bogota'), pages, items),
    ).toBe(leaf)
    // `/?city=Bogotá` muestra lo mismo que «Apartamentos en venta en Bogotá».
    expect(matchLanding(params('city=Bogot%C3%A1&utm_source=ig'), pages, items)).toBe(leaf)
    expect(matchLanding(params('city=Cali'), pages, items)).toBeNull()
    expect(matchLanding(params('q=piscina'), pages, items)).toBeNull()
    expect(matchLanding(params('city=Bogotá&bedroomsMin=3'), pages, items)).toBeNull()
    expect(matchLanding(params('city=Bogotá&city=Cali'), pages, items)).toBeNull()
  })

  it('descripción desde los datos (cantidad, precio desde y áreas), ≤ 160 caracteres', () => {
    const items = many(7, 'Ciudad A')
    const [page] = landingPages(items)
    if (!page) throw new Error('sin página')
    const d = landingDescription(page, items)
    expect(d.length).toBeLessThanOrEqual(160)
    expect(d.length).toBeGreaterThanOrEqual(120)
    expect(d).toMatch(/^7 apartamentos en venta en Ciudad A, desde \$\s?\d/)
    expect(d).toMatch(/de \d+ a \d+ m²/)
    expect(fitSentences(['a'.repeat(150), 'b'.repeat(20), 'c.'])).toBe(`${'a'.repeat(150)} c.`)
  })
})

describe('inicio y documento (seo-home)', () => {
  it('resumen nacional: tipos y operaciones reales, ciudades por cantidad', () => {
    const one = homeSummary(many(7, 'Ciudad A'))
    expect(one?.heading).toBe('Apartamentos en venta en Colombia')
    expect(one?.description).toMatch(
      /^Apartamentos en venta en Colombia: 7 inmuebles publicados en Ciudad A, con fotos, precios y ubicación\. Agenda tu visita por WhatsApp con Bizzgrowth ARM\.$/,
    )
    const mixed = homeSummary([
      ...many(2, 'Bogotá', 'house', 'rent'),
      ...many(5, 'Medellín'),
      ...many(1, 'Cali', 'land'),
      ...many(1, 'Pasto', 'office'),
    ])
    expect(mixed?.heading).toBe('Inmuebles en venta y arriendo en Colombia')
    expect(mixed?.description).toContain('en Medellín, Bogotá y Cali y más ciudades')
    expect(mixed?.description.length).toBeLessThanOrEqual(160)
    expect(homeSummary([])).toBeNull()
  })

  it('JSON-LD del inicio: la marca con zona = ciudades con inventario, sitio con buscador, ItemList', () => {
    const items = many(3, 'Ciudad A')
    const summary = homeSummary(items)
    if (!summary) throw new Error('sin resumen')
    const m = homeMeta(BASE, items, summary)
    expect(m.title).toBe('Bizzgrowth ARM · Apartamentos en venta en Colombia')
    const graph = (m.jsonLd?.['@graph'] ?? []) as Record<string, unknown>[]
    const types = graph.map((g) => g['@type'])
    expect(types).toContainEqual(['RealEstateAgent', 'GeneralContractor'])
    expect(types).toContain('WebSite')
    expect(types).toContain('ItemList')
    const org = graph[0]
    expect(org?.areaServed).toEqual([{ '@type': 'City', name: 'Ciudad A' }])
    expect(graph.find((g) => g['@type'] === 'WebSite')).toMatchObject({
      alternateName: ['ARM'],
    })
  })

  it('búsqueda: título, canonical, ItemList y H1 desde los datos (H1 original guardado)', () => {
    const items = many(4, 'Bogotá')
    const [page] = landingPages(items)
    if (!page) throw new Error('sin página')
    const doc = `<html><head><title>x</title><meta name="description" content="y" /><link rel="canonical" href="${BASE}/"><script type="application/ld+json">{"viejo":true}</script></head><body><h1 id="portal-titulo" class="a">¿Dónde quieres vivir?</h1></body></html>`
    const html = replaceHeading(injectMeta(doc, landingMeta(BASE, page, items)), page.heading)
    expect(html).toContain('<title>Apartamentos en venta en Bogotá · Bizzgrowth ARM</title>')
    expect(html).toContain(
      `<link rel="canonical" href="${BASE}/?operationType=sale&amp;propertyType=apartment&amp;city=Bogot%C3%A1" />`,
    )
    expect(html).toContain(
      '<h1 id="portal-titulo" class="a" data-ssr-default="¿Dónde quieres vivir?">Apartamentos en venta en Bogotá</h1>',
    )
    // El JSON-LD estático del build se reemplaza (un solo bloque).
    expect(html).not.toContain('"viejo"')
    expect(html.match(/application\/ld\+json/g)).toHaveLength(1)
    expect(html).toContain('"@type":"ItemList"')
    expect(html.match(/rel="canonical"/g)).toHaveLength(1)
  })
})
