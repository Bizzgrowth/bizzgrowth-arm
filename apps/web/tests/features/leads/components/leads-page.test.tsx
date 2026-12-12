import type { LeadListItem, Paginated } from '@inmobiliaria/contracts'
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
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { leads } from '@/mocks/handlers/crm-seed'
import { leadHandlers } from '@/mocks/handlers/leads'
import { propertyHandlers } from '@/mocks/handlers/properties'
import { LeadsPage } from '../../../../src/features/leads/components/leads-page'
import { setStatusInPage } from '../../../../src/features/leads/mutations'
import { validateLeadSearch } from '../../../../src/features/leads/search'
import { axeViolations } from '../../../support/axe'
import { createTestQueryClient, makeSession } from '../../../support/utils'

const server = setupServer(...leadHandlers, ...propertyHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

/** Árbol mínimo con el mismo id de ruta que la app (`/_app/leads/`). */
async function renderPage(url: string, role: 'admin' | 'read_only' = 'admin') {
  const root = createRootRoute({ component: () => <Outlet /> })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: () => <Outlet /> })
  const list = createRoute({
    getParentRoute: () => app,
    path: 'leads/',
    validateSearch: validateLeadSearch,
    component: LeadsPage,
  })
  const detail = createRoute({
    getParentRoute: () => app,
    path: 'leads/$id',
    component: () => null,
  })
  const create = createRoute({
    getParentRoute: () => app,
    path: 'leads/new',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([list, detail, create])]),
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

const total = leads.length
const countOf = (status: string) => leads.filter((l) => l.status === status).length

describe('Leads: vistas y filtro por estado', () => {
  it('los títulos de las tarjetas siguen al h1 sin saltar niveles', async () => {
    await renderPage('/leads')
    const card = await screen.findByRole('article', { name: 'Daniela Cárdenas' })
    expect(within(card).getByRole('heading', { level: 2, name: 'Daniela Cárdenas' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'Leads' })).toBeTruthy()
    expect(await axeViolations(document.body, ['heading-order'])).toEqual([])
  })

  it('por defecto muestra tarjetas, sin columnas de kanban, y "Todos" con el total', async () => {
    await renderPage('/leads')
    expect(await screen.findByRole('article', { name: 'Daniela Cárdenas' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: /^Etapa / })).toBeNull()
    expect(screen.queryByText('Kanban')).toBeNull()

    const chips = screen.getByRole('radiogroup', { name: 'Filtrar por estado' })
    const all = within(chips).getByRole('radio', { name: /Todos/ })
    expect(all.getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(all.textContent).toContain(String(total)))
    const nuevo = within(chips).getByRole('radio', { name: /Nuevo/ })
    await waitFor(() => expect(nuevo.textContent).toContain(String(countOf('new'))))
  })

  it('los conteos respetan los demás filtros (origen)', async () => {
    await renderPage('/leads?source=web')
    const chips = await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
    const web = leads.filter((l) => l.source === 'web').length
    await waitFor(() =>
      expect(within(chips).getByRole('radio', { name: /Todos/ }).textContent).toContain(
        String(web),
      ),
    )
  })

  it('elegir un estado filtra el listado y lo refleja en la URL', async () => {
    const user = userEvent.setup()
    const router = await renderPage('/leads?page=2')
    const chips = await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
    await user.click(within(chips).getByRole('radio', { name: /Calificado/ }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({ status: 'qualified' }))
    expect(router.state.location.search.page).toBeUndefined()
    await waitFor(() =>
      expect(screen.queryByRole('article', { name: 'Daniela Cárdenas' })).toBeNull(),
    )
    expect(await screen.findByRole('article', { name: 'Valeria Zapata' })).toBeTruthy()
  })

  it('la vista de lista muestra la tabla y conserva la vista en la URL', async () => {
    const user = userEvent.setup()
    const router = await renderPage('/leads?sort=name')
    await screen.findByRole('article', { name: 'Daniela Cárdenas' })
    await user.click(screen.getByRole('radio', { name: 'Lista' }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ view: 'table', sort: 'name' }),
    )
    const table = await screen.findByRole('table')
    expect(within(table).getByRole('columnheader', { name: 'Estado' })).toBeTruthy()
    expect(within(table).getByText('Daniela Cárdenas')).toBeTruthy()
  })

  it('el estado se cambia desde la tarjeta (menú) y se refresca el listado', async () => {
    const user = userEvent.setup()
    const target = leads.find((l) => l.name === 'Daniela Cárdenas')
    if (!target) throw new Error('seed sin Daniela')
    const previous = target.status
    await renderPage('/leads')
    const card = await screen.findByRole('article', { name: 'Daniela Cárdenas' })
    await user.click(within(card).getByRole('button', { name: /Cambiar estado/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: 'Contactado' }))
    await waitFor(() =>
      expect(
        within(screen.getByRole('article', { name: 'Daniela Cárdenas' })).getByRole('button', {
          name: /Contactado/,
        }),
      ).toBeTruthy(),
    )
    await waitFor(() => expect(target.status).toBe('contacted'))
    target.status = previous
  })

  it('solo lectura ve el estado sin menú y sin botón "Nuevo lead"', async () => {
    await renderPage('/leads', 'read_only')
    const card = await screen.findByRole('article', { name: 'Daniela Cárdenas' })
    expect(within(card).queryByRole('button', { name: /Cambiar estado/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Nuevo lead/ })).toBeNull()
  })
})

describe('setStatusInPage', () => {
  const page = (items: Pick<LeadListItem, 'id' | 'status'>[]) =>
    ({
      items,
      page: 1,
      pageSize: 20,
      total: items.length,
      totalPages: 1,
    }) as unknown as Paginated<LeadListItem>

  it('cambia el estado del lead en la página', () => {
    const p = page([
      { id: 'a', status: 'new' },
      { id: 'b', status: 'won' },
    ])
    expect(setStatusInPage(p, 'a', 'qualified').items[0]?.status).toBe('qualified')
  })

  it('devuelve la misma página si no está o no cambia', () => {
    const p = page([{ id: 'a', status: 'new' }])
    expect(setStatusInPage(p, 'zzz', 'won')).toBe(p)
    expect(setStatusInPage(p, 'a', 'new')).toBe(p)
  })
})
