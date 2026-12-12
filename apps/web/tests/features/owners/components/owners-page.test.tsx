import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { ownerHandlers } from '@/mocks/handlers/owners'
import { OwnersPage } from '../../../../src/features/owners/components/owners-page'
import { validateOwnerSearch } from '../../../../src/features/owners/search'
import { createTestQueryClient, makeSession } from '../../../support/utils'

const server = setupServer(...ownerHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

async function renderPage(url: string, role: 'admin' | 'read_only' = 'admin') {
  const root = createRootRoute({ component: () => <Outlet /> })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: () => <Outlet /> })
  const page = createRoute({
    getParentRoute: () => app,
    path: 'owners',
    validateSearch: validateOwnerSearch,
    component: OwnersPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([page])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
  return router
}

describe('Propietarios', () => {
  it('explica qué es un propietario y muestra tarjetas con contacto, propiedades y visitas', async () => {
    await renderPage('/owners')
    expect(screen.getByText(/dueños de los inmuebles que administras/i)).toBeTruthy()
    const card = await screen.findByRole('article', { name: 'Jorge Iván Londoño' })
    expect(within(card).getByText('Aprueba cada visita')).toBeTruthy()
    expect(within(card).getByText(/propiedad/)).toBeTruthy()
    expect(within(card).getByText('jorge.londono@ejemplo.com')).toBeTruthy()
    expect(within(card).getByText(/Prefiere visitas en la tarde/)).toBeTruthy()
    const free = await screen.findByRole('article', { name: 'María Fernanda Ochoa' })
    expect(within(free).getByText('Visitas libres')).toBeTruthy()
  })

  it('barra común: búsqueda, filtro, orden, vista y "Nuevo propietario" en la misma barra', async () => {
    await renderPage('/owners')
    const toolbar = screen.getByRole('toolbar', { name: 'Herramientas del listado' })
    expect(within(toolbar).getByRole('searchbox')).toBeTruthy()
    expect(
      within(toolbar).getByRole('combobox', { name: 'Filtrar por aprobación de visitas' }),
    ).toBeTruthy()
    expect(within(toolbar).getByRole('combobox', { name: 'Ordenar por' })).toBeTruthy()
    expect(within(toolbar).getByRole('radiogroup', { name: 'Vista' })).toBeTruthy()
    expect(within(toolbar).getByRole('button', { name: 'Nuevo propietario' })).toBeTruthy()
  })

  it('la vista de lista muestra encabezados y queda en la URL', async () => {
    const user = userEvent.setup()
    const router = await renderPage('/owners')
    await screen.findByRole('article', { name: 'Jorge Iván Londoño' })
    await user.click(screen.getByRole('radio', { name: 'Lista' }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({ view: 'table' }))
    const table = await screen.findByRole('table')
    for (const h of ['Propietario', 'Contacto', 'Propiedades', 'Visitas']) {
      expect(within(table).getByRole('columnheader', { name: h })).toBeTruthy()
    }
    expect(
      within(table).getByRole('button', { name: 'Ver ficha de Jorge Iván Londoño' }),
    ).toBeTruthy()
  })

  it('sin propietarios explica para qué sirven y cómo empezar', async () => {
    server.use(
      http.get(`${API_BASE}/v1/owners`, () =>
        HttpResponse.json({
          success: true,
          data: { items: [], total: 0, page: 1, pageSize: 15, totalPages: 0 },
        }),
      ),
    )
    await renderPage('/owners')
    expect(await screen.findByText('Aún no hay propietarios')).toBeTruthy()
    expect(screen.getByText('Registra al dueño')).toBeTruthy()
    expect(screen.getByText('Asócialo a sus inmuebles')).toBeTruthy()
    expect(screen.getByText('Define cómo se agendan las visitas')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Registrar el primero/ })).toBeTruthy()
  })

  it('solo lectura no ve el botón de crear', async () => {
    await renderPage('/owners', 'read_only')
    await screen.findByRole('article', { name: 'Jorge Iván Londoño' })
    expect(screen.queryByRole('button', { name: 'Nuevo propietario' })).toBeNull()
  })
})
