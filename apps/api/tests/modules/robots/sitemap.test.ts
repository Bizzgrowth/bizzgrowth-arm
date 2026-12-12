import { describe, expect, it } from 'vitest'
import type { CatalogEntry } from '../../../src/modules/robots/inventory'
import { renderSitemap } from '../../../src/modules/robots/service'

/*
 * con UNA sola inmobiliaria publicando, su catálogo `/p/:slug` repite el portal `/` (su
 * canonical apunta al portal): el sitemap no lo lista, pero sí sus fichas.
 */

const BASE = 'https://portal.test'
const at = new Date('2026-11-20T10:00:00Z')
const entry = (slug: string, ids: string[]): CatalogEntry => ({
  slug,
  name: slug,
  properties: ids.map((id) => ({
    id,
    title: `Inmueble ${id}`,
    propertyType: 'apartment',
    operationType: 'sale',
    isForSale: true,
    isForRent: false,
    city: 'Bogotá',
    zone: null,
    price: 300_000_000,
    currency: 'COP',
    area: 60,
    images: [],
    updatedAt: at,
  })),
})

describe('sitemap y catálogos ', () => {
  it('una sola inmobiliaria: sin `/p/:slug`, con sus fichas y el portal', () => {
    const xml = renderSitemap(BASE, [entry('arm-demo', ['a1', 'a2'])])
    expect(xml).toContain(`<loc>${BASE}/</loc>`)
    expect(xml).not.toContain(`<loc>${BASE}/p/arm-demo</loc>`)
    expect(xml).toContain(`<loc>${BASE}/p/arm-demo/propiedades/a1</loc>`)
    expect(xml).toContain(`<loc>${BASE}/p/arm-demo/propiedades/a2</loc>`)
  })

  it('varias inmobiliarias publicando: cada catálogo es una página propia', () => {
    const xml = renderSitemap(BASE, [entry('arm-demo', ['a1']), entry('andina', ['b1'])])
    expect(xml).toContain(`<loc>${BASE}/p/arm-demo</loc>`)
    expect(xml).toContain(`<loc>${BASE}/p/andina</loc>`)
  })
})
