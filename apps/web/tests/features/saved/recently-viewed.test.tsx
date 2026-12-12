import type { PortalListItem } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { renderToString } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RecentlyViewedSection } from '@/features/saved/recently-viewed'
import {
  getViewed,
  recordView,
  resetViewedStoreForTests,
  VIEWED_STORAGE_KEY,
} from '@/features/saved/viewed-store'
import { portalItem } from '../../support/portal-item'
import { createTestQueryClient } from '../../support/utils'

const ACTIVE = '7a3e5c1d-2b4f-4e6a-8c9d-000000000001'
const OTHER = '7a3e5c1d-2b4f-4e6a-8c9d-000000000002'
const SOLD = '7a3e5c1d-2b4f-4e6a-8c9d-000000000003'

const live: Record<string, PortalListItem> = {
  [ACTIVE]: portalItem({ id: ACTIVE, title: 'Apartamento en Laureles' }),
  [OTHER]: portalItem({ id: OTHER, title: 'Casa en El Poblado', zone: 'El Poblado' }),
}
let requests = 0
const server = setupServer(
  http.get('*/public/portal/saved', ({ request }) => {
    requests++
    const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',')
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
const settled = () => waitFor(() => expect(client.isFetching()).toBe(0))

function renderSection() {
  client = createTestQueryClient()
  return render(
    <QueryClientProvider client={client}>
      <RecentlyViewedSection />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  resetViewedStoreForTests()
  requests = 0
  document.querySelector('[data-public-toast]')?.remove()
})

describe('"Vistos recientemente" en la portada', () => {
  it('HTML del build: solo un marcador fuera del flujo (nada indexable ni datos)', () => {
    recordView(ACTIVE)
    const html = renderToString(
      <QueryClientProvider client={createTestQueryClient()}>
        <RecentlyViewedSection />
      </QueryClientProvider>,
    )
    expect(html).toBe(
      '<span aria-hidden="true" class="pointer-events-none absolute size-px"></span>',
    )
  })

  it('sin historial no se pinta nada ni se llama a la API', () => {
    const { container } = renderSection()
    expect(container.innerHTML).toBe('')
    expect(requests).toBe(0)
  })

  it('muestra solo los que siguen publicados, en orden de visita, y olvida los retirados', async () => {
    recordView(OTHER, new Date('2026-11-01T00:00:00Z'))
    recordView(SOLD, new Date('2026-11-02T00:00:00Z'))
    recordView(ACTIVE, new Date('2026-11-03T00:00:00Z'))
    renderSection()
    const list = await screen.findByRole('list', { name: 'Vistos recientemente' })
    const links = within(list).getAllByRole('link')
    expect(links.map((a) => a.textContent)).toEqual([
      expect.stringContaining('Apartamento en Laureles'),
      expect.stringContaining('Casa en El Poblado'),
    ])
    // La tarjeta del portal, con su corazón.
    expect(within(list).getAllByRole('button', { name: /^Guardar/ })).toHaveLength(2)
    await waitFor(() => expect(getViewed().map((e) => e.id)).toEqual([ACTIVE, OTHER]))
    await settled()
  })

  it('si todos se retiraron, la sección no aparece y el historial queda vacío', async () => {
    recordView(SOLD)
    const { container } = renderSection()
    await waitFor(() => expect(getViewed()).toEqual([]))
    expect(container.innerHTML).toBe('')
    await settled()
  })

  it('"Borrar historial" con "Deshacer"', async () => {
    recordView(ACTIVE)
    renderSection()
    await screen.findByRole('list', { name: 'Vistos recientemente' })
    fireEvent.click(screen.getByRole('button', { name: 'Borrar historial' }))
    expect(localStorage.getItem(VIEWED_STORAGE_KEY)).toBeNull()
    expect(screen.queryByRole('region', { name: 'Vistos recientemente' })).toBeNull()
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
    const toast = document.querySelector<HTMLElement>('[data-public-toast]')
    if (!toast) throw new Error('sin aviso')
    expect(toast.textContent).toMatch('Historial borrado')
    fireEvent.click(within(toast).getByRole('button', { name: 'Deshacer' }))
    expect(await screen.findByRole('region', { name: 'Vistos recientemente' })).toBeTruthy()
    await settled()
  })
})
