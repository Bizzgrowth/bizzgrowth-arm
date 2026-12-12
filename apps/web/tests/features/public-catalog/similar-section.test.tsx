import type { PublicProperty, PublicSimilar } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { catalogHrefFor } from '@/features/public-catalog/similar-properties'
import { SimilarSection } from '@/features/public-catalog/similar-section'
import { pub } from '@/mocks/handlers/shared-b'
import { createTestQueryClient } from '../../support/utils'

/* "Inmuebles similares" de la ficha: diferido por visibilidad, oculto si no hay ninguno. */

const REF = {
  id: '00000000-0000-4000-8000-000000000001',
  operationType: 'sale',
  isForSale: true,
  isForRent: false,
  propertyType: 'apartment',
  city: 'Medellín',
} as PublicProperty

const card = (n: number) => ({
  id: `00000000-0000-4000-8000-00000000001${n}`,
  propertyCode: null,
  title: `Apto ${n}`,
  propertyType: 'apartment',
  operationType: 'sale',
  isForSale: true,
  isForRent: false,
  price: 400_000_000 + n,
  rentPrice: null,
  adminFee: null,
  currency: 'COP',
  city: 'Medellín',
  state: 'Antioquia',
  zone: 'Laureles',
  latitude: null,
  longitude: null,
  locationPrecision: 'approximate',
  bedrooms: 3,
  bathrooms: 2,
  parkingSpots: null,
  storageRooms: 0,
  reserved: false,
  totalArea: null,
  builtArea: 90,
  stratum: null,
  yearBuilt: null,
  amenities: [],
  images: [`/media/seed/apto-${n}.webp`],
  isFeatured: false,
  updatedAt: '2026-11-01T00:00:00.000Z',
  coverThumbUrl: null,
  coverVariants: [],
  galleryThumbs: [],
  tenant: {
    name: 'Andina Propiedades',
    slug: 'andina',
    logoUrl: null,
    contactPhone: null,
    contactChannel: null,
    showPrices: true,
    whatsappMessage: null,
  },
})

let response: { status: number; data?: PublicSimilar } = { status: 200, data: { items: [] } }
let calls = 0
const server = setupServer(
  http.get(pub('/catalog/:slug/properties/:id/similar'), () => {
    calls += 1
    return response.status === 200
      ? HttpResponse.json({ success: true, data: response.data })
      : HttpResponse.json(
          { success: false, error: { code: 'NOT_FOUND', message: 'No encontrado' } },
          { status: response.status },
        )
  }),
)

let notify: ((entries: { isIntersecting: boolean }[]) => void) | undefined
beforeAll(() => server.listen())
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllGlobals()
  calls = 0
  notify = undefined
})

function setup(data: PublicSimilar | null, status = 200) {
  response = { status, data: data ?? undefined }
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        notify = cb
      }
      observe() {}
      disconnect() {}
    },
  )
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <SimilarSection slug="andina" property={REF} />
    </QueryClientProvider>,
  )
}

describe('inmuebles similares en la ficha', () => {
  it('no pide nada hasta acercarse; luego pinta un carrusel accesible con enlaces reales', async () => {
    setup({ items: [card(1), card(2), card(3)] } as PublicSimilar)
    await new Promise((r) => setTimeout(r, 30))
    expect(calls).toBe(0)
    expect(screen.queryByRole('heading', { name: 'Inmuebles similares' })).toBeNull()

    act(() => notify?.([{ isIntersecting: true }]))
    const heading = await screen.findByRole('heading', { name: 'Inmuebles similares' })
    expect(heading.className).toContain('font-serif')
    expect(calls).toBe(1)
    const list = screen.getByRole('list', { name: 'Inmuebles similares' })
    // Solo las tarjetas (cada una lleva dentro su propia lista de características).
    const items = [...list.children]
    expect(items).toHaveLength(3)
    expect(items.every((li) => li.tagName === 'LI')).toBe(true)
    expect(items[0]?.className).toContain('snap-start')
    // SEO: cada tarjeta es un <a href> rastreable hacia la ficha.
    const links = within(list).getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/p/andina/propiedades/00000000-0000-4000-8000-000000000011',
      '/p/andina/propiedades/00000000-0000-4000-8000-000000000012',
      '/p/andina/propiedades/00000000-0000-4000-8000-000000000013',
    ])
    const all = screen.getByRole('link', { name: /Ver todos/ })
    expect(all.getAttribute('href')).toBe(
      '/p/andina?operationType=sale&propertyType=apartment&city=Medell%C3%ADn',
    )
  })

  it('sin similares (o con error) la sección no aparece', async () => {
    const { container } = setup({ items: [] })
    act(() => notify?.([{ isIntersecting: true }]))
    await waitFor(() => expect(calls).toBe(1))
    await waitFor(() => expect(container.querySelector('[aria-busy]')).toBeNull())
    expect(container.querySelector('section')).toBeNull()
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('error de la API → nada (contenido secundario)', async () => {
    const { container } = setup(null, 404)
    act(() => notify?.([{ isIntersecting: true }]))
    await waitFor(() => expect(calls).toBe(1))
    await waitFor(() => expect(container.querySelector('[aria-busy]')).toBeNull())
    expect(container.querySelector('section')).toBeNull()
  })

  it('"Ver todos": sin operación si está en venta y arriendo; ciudad sin espacios', () => {
    expect(
      catalogHrefFor('mi-inmo', {
        operationType: 'rent',
        isForSale: true,
        isForRent: true,
        propertyType: 'house',
        city: ' Envigado ',
      }),
    ).toBe('/p/mi-inmo?propertyType=house&city=Envigado')
    expect(
      catalogHrefFor('mi-inmo', {
        operationType: 'rent',
        isForSale: false,
        isForRent: true,
        propertyType: 'office',
        city: '',
      }),
    ).toBe('/p/mi-inmo?operationType=rent&propertyType=office')
  })
})
