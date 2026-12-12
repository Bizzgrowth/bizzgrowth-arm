import type { PortalListItem } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SavedList } from '@/features/saved/saved-list'
import {
  getSaved,
  resetSavedStoreForTests,
  SAVED_STORAGE_KEY,
  type SavedEntry,
} from '@/features/saved/saved-store'
import { MotionProvider } from '@/motion/motion-provider'
import { portalItem } from '../../support/portal-item'
import { createTestQueryClient } from '../../support/utils'

const AVAILABLE = '7a3e5c1d-2b4f-4e6a-8c9d-000000000001'
const HIDDEN_PRICE = '7a3e5c1d-2b4f-4e6a-8c9d-000000000002'
const GONE = '7a3e5c1d-2b4f-4e6a-8c9d-000000000003'

const entry = (id: string, title: string, savedAt: string): SavedEntry => ({
  id,
  slug: 'andina-propiedades',
  savedAt,
  snap: { title, propertyType: 'house', zone: 'Poblado', city: 'Medellín', cover: '/media/x.jpg' },
})

let requested: string[] = []
const live: Record<string, PortalListItem> = {
  [AVAILABLE]: portalItem({ id: AVAILABLE, title: 'Apartamento disponible' }),
  // La inmobiliaria pasó a ocultar sus precios: la API ya no los envía.
  [HIDDEN_PRICE]: portalItem({
    id: HIDDEN_PRICE,
    title: 'Casa con precio oculto',
    price: null,
    tenant: { ...portalItem().tenant, showPrices: false },
  }),
}
const server = setupServer(
  http.get('*/public/portal/saved', ({ request }) => {
    const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',')
    requested = ids
    return HttpResponse.json({
      success: true,
      data: { items: ids.flatMap((id) => (live[id] ? [live[id]] : [])) },
    })
  }),
)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

let client = createTestQueryClient()
/** Sin peticiones en vuelo al terminar (si no, happy-dom las aborta al cerrar la ventana). */
const settled = () => waitFor(() => expect(client.isFetching()).toBe(0))

function renderList() {
  client = createTestQueryClient()
  return render(
    <QueryClientProvider client={client}>
      <MotionProvider>
        <SavedList />
      </MotionProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  resetSavedStoreForTests()
  requested = []
})

describe('/guardados', () => {
  it('sin guardados: estado vacío con acceso a explorar (sin pedir nada a la API)', () => {
    renderList()
    expect(screen.getByRole('heading', { name: 'Aún no tienes guardados' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Explorar inmuebles/ }).getAttribute('href')).toBe('/')
    expect(requested).toEqual([])
  })

  it('disponibles con sus datos de HOY y retirados en gris, del más reciente al más antiguo', async () => {
    localStorage.setItem(
      SAVED_STORAGE_KEY,
      JSON.stringify([
        entry(AVAILABLE, 'Apartamento disponible', '2026-11-03T00:00:00Z'),
        entry(GONE, 'Casa vendida', '2026-11-02T00:00:00Z'),
        entry(HIDDEN_PRICE, 'Casa con precio oculto', '2026-11-01T00:00:00Z'),
      ]),
    )
    renderList()
    expect(screen.getByText('3 inmuebles guardados')).toBeTruthy()
    const list = await screen.findByRole('list', { name: 'Inmuebles guardados' })
    await waitFor(() => expect(within(list).getAllByRole('link')).toHaveLength(2))
    expect([...requested].sort()).toEqual([AVAILABLE, GONE, HIDDEN_PRICE].sort())
    const titles = within(list)
      .getAllByRole('link')
      .map((a) => a.textContent)
    expect(titles[0]).toMatch('Apartamento disponible')
    expect(titles[1]).toMatch('Casa con precio oculto')
    // Precio: el de la API (oculto → "Precio a consultar"), nunca el de antes.
    expect(within(list).getByText('Precio a consultar')).toBeTruthy()
    const gone = screen.getByRole('region', { name: 'Ya no están disponibles' })
    expect(within(gone).getByText('Ya no está disponible')).toBeTruthy()
    expect(within(gone).queryByRole('link')).toBeNull()
    fireEvent.click(within(gone).getByRole('button', { name: /^Quitar\s*: Casa vendida/ }))
    expect(getSaved().map((e) => e.id)).toEqual([AVAILABLE, HIDDEN_PRICE])
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Ya no están disponibles' })).toBeNull(),
    )
    await settled()
  })

  it('"Quitar" en una disponible y "Vaciar" con confirmación', async () => {
    localStorage.setItem(
      SAVED_STORAGE_KEY,
      JSON.stringify([
        entry(AVAILABLE, 'Apartamento disponible', '2026-11-03T00:00:00Z'),
        entry(HIDDEN_PRICE, 'Casa con precio oculto', '2026-11-01T00:00:00Z'),
      ]),
    )
    renderList()
    const list = await screen.findByRole('list', { name: 'Inmuebles guardados' })
    await waitFor(() => expect(within(list).getAllByRole('link')).toHaveLength(2))
    fireEvent.click(
      within(list).getByRole('button', { name: /^Quitar\s*: Apartamento disponible/ }),
    )
    expect(getSaved().map((e) => e.id)).toEqual([HIDDEN_PRICE])
    await settled()
    fireEvent.click(screen.getByRole('button', { name: 'Vaciar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, vaciar' }))
    expect(getSaved()).toEqual([])
    expect(screen.getByRole('heading', { name: 'Aún no tienes guardados' })).toBeTruthy()
  })
})
