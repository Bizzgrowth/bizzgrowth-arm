import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { properties } from '@/mocks/handlers/crm-seed'
import { propertyHandlers } from '@/mocks/handlers/properties'
import { PropertiesPage } from '../../../src/features/properties/components/properties-page'
import { validatePropertySearch } from '../../../src/features/properties/search'
import { createTestQueryClient, makeSession } from '../../support/utils'

// Sin fotos remotas: happy-dom intentaría descargarlas.
for (const p of properties) p.images = []

const server = setupServer(...propertyHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

/** Árbol mínimo con el mismo id de ruta que la app (`/_app/properties/`). */
async function renderPage(url: string) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: () => <Outlet /> })
  const list = createRoute({
    getParentRoute: () => app,
    path: 'properties/',
    validateSearch: validatePropertySearch,
    component: PropertiesPage,
  })
  const detail = createRoute({
    getParentRoute: () => app,
    path: 'properties/$id',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([list, detail])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('agent'))
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router as never} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return router
}

describe('Propiedades: filtros ↔ URL', () => {
  it('lee los filtros de la URL y consulta la API con ellos', async () => {
    const router = await renderPage('/properties?op=rent&city=Medell%C3%ADn&q=laureles')
    expect(await screen.findByText('Apartaestudio amoblado en Laureles')).toBeTruthy()
    // Solo aparece la de arriendo en Laureles (la de venta en Laureles queda fuera).
    expect(screen.queryByText('Apartamento con balcón en Laureles')).toBeNull()
    expect((screen.getByRole('searchbox', { name: /buscar/i }) as HTMLInputElement).value).toBe(
      'laureles',
    )
    const chips = screen.getByLabelText('Filtros activos')
    expect(within(chips).getByText('Arriendo')).toBeTruthy()
    expect(within(chips).getByText('Medellín')).toBeTruthy()
    expect(router.state.location.search).toMatchObject({
      op: 'rent',
      city: 'Medellín',
      q: 'laureles',
    })
  })

  it('quitar un filtro actualiza la URL y vuelve a la página 1', async () => {
    const user = userEvent.setup()
    const router = await renderPage('/properties?op=rent&city=Medell%C3%ADn&page=2')
    await screen.findByLabelText('Filtros activos')
    await user.click(screen.getByRole('button', { name: 'Quitar filtro Arriendo' }))
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('op'))
    expect(router.state.location.search).toMatchObject({ city: 'Medellín' })
    expect(router.state.location.search.page).toBeUndefined()
  })

  it('la búsqueda escribe `q` en la URL (con debounce) y la vista conserva la página', async () => {
    const user = userEvent.setup()
    const router = await renderPage('/properties?page=1')
    await screen.findByText('Apartamento moderno con vista en El Poblado')
    await user.type(screen.getByRole('searchbox', { name: /buscar/i }), 'envigado')
    await waitFor(() => expect(router.state.location.search.q).toBe('envigado'), { timeout: 1500 })
    expect(await screen.findByText('Casa campestre en Envigado con jardín')).toBeTruthy()

    await act(() => router.navigate({ to: '/properties', search: { q: 'envigado', page: 2 } }))
    await user.click(screen.getByRole('radio', { name: 'Lista' }))
    await waitFor(() => expect(router.state.location.search.view).toBe('table'))
    expect(router.state.location.search.page).toBe(2)
  })

  it('"Limpiar filtros" deja solo la vista', async () => {
    const user = userEvent.setup()
    const router = await renderPage('/properties?view=table&type=house&beds=3')
    await screen.findByLabelText('Filtros activos')
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    await waitFor(() => expect(router.state.location.search).toEqual({ view: 'table' }))
  })
})

describe('validatePropertySearch', () => {
  it('descarta valores inválidos y normaliza números', () => {
    expect(
      validatePropertySearch({
        type: 'castle',
        op: 'rent',
        page: '0',
        min: '-5',
        max: '900',
        beds: '2.7',
        sort: 'hack',
      }),
    ).toMatchObject({
      type: undefined,
      op: 'rent',
      page: undefined,
      min: undefined,
      max: 900,
      beds: 2,
      sort: undefined,
    })
  })
})
