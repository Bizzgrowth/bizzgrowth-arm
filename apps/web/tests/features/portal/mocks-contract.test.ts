import {
  CARD_GALLERY_MAX,
  CARD_PHOTO_MAX_WIDTH,
  paginatedSchema,
  portalHighlightsSchema,
  portalPropertyPageSchema,
  portalSavedResultSchema,
  propertyListItemSchema,
} from '@inmobiliaria/contracts'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api } from '@/lib/api-client'
import { propertyHandlers } from '@/mocks/handlers/properties'
import { publicHandlers } from '@/mocks/handlers/public'

/** Los mocks de demostración cumplen los contratos con `galleryThumbs`. */
const server = setupServer(...publicHandlers, ...propertyHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

type Thumbs = { url: string; variants: { width: number }[] }[]

function expectLight(thumbs: Thumbs, images: string[]) {
  expect(thumbs.length).toBeLessThanOrEqual(CARD_GALLERY_MAX - 1)
  expect(thumbs.length).toBeLessThanOrEqual(Math.max(0, images.length - 1))
  for (const t of thumbs) {
    // Nunca la foto completa de la ficha.
    expect(images).not.toContain(t.url)
    expect(t.variants.every((v) => v.width <= CARD_PHOTO_MAX_WIDTH)).toBe(true)
  }
}

describe('mocks del portal y de propiedades ↔ contratos', () => {
  it('portal: listado e inicio con fotos livianas para el ciclo', async () => {
    const page = await api.get('/public/portal/properties', {
      query: { pageSize: 24 },
      schema: portalPropertyPageSchema,
    })
    expect(page.items.some((p) => p.galleryThumbs.length > 0)).toBe(true)
    for (const p of page.items) expectLight(p.galleryThumbs, p.images)
    const home = await api.get('/public/portal/highlights', { schema: portalHighlightsSchema })
    for (const p of [...home.featured, ...home.recent]) expectLight(p.galleryThumbs, p.images)
  })

  it('portal: guardados solo devuelve los que existen y valida los ids', async () => {
    const page = await api.get('/public/portal/properties', {
      query: { pageSize: 2 },
      schema: portalPropertyPageSchema,
    })
    const known = page.items.map((p) => p.id)
    const unknown = '00000000-0000-4000-8000-000000000000'
    const saved = await api.get('/public/portal/saved', {
      query: { ids: [...known, unknown].join(',') },
      schema: portalSavedResultSchema,
    })
    expect(saved.items.map((p) => p.id).sort()).toEqual([...known].sort())
    await expect(api.get('/public/portal/saved', { query: { ids: 'x' } })).rejects.toMatchObject({
      status: 400,
    })
  })

  it('panel: listado de propiedades', async () => {
    const page = await api.get('/v1/properties', {
      query: { pageSize: 20 },
      schema: paginatedSchema(propertyListItemSchema),
    })
    expect(page.items.some((p) => p.galleryThumbs.length > 0)).toBe(true)
    for (const p of page.items) expectLight(p.galleryThumbs, p.images)
  })
})
