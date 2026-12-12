import type { PropertyListItem, UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PropertiesPage } from '@/features/properties/components/properties-page'
import { PropertyActions } from '@/features/properties/components/property-actions'
import { PropertyCard } from '@/features/properties/components/property-card'
import { validatePropertySearch } from '@/features/properties/search'
import { queryKeys } from '@/lib/query-keys'
import { properties } from '@/mocks/handlers/crm-seed'
import { propertyHandlers } from '@/mocks/handlers/properties'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * «⋯» y clic derecho en el listado de Propiedades: mismas opciones que «Más» de la ficha
 * (fuente única `usePropertyActions`), según el rol, sin navegar al usar el menú, con el cambio
 * reflejado al instante y eliminar con confirmación.
 */

// Sin fotos remotas: happy-dom intentaría descargarlas.
for (const p of properties) p.images = []

const server = setupServer(...propertyHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const base = properties.find((p) => p.status === 'active' && !p.isFeatured && !p.moderation)
if (!base) throw new Error('falta una propiedad activa sin destacar en los datos de ejemplo')
const { description: _d, ...rest } = base
const item = (over: Partial<PropertyListItem> = {}): PropertyListItem => ({
  ...rest,
  owner: null,
  galleryThumbs: [],
  assistantShownCount: 0,
  ...over,
})

/** Router en memoria con el listado, la ficha y el formulario (mismos ids que la app). */
async function renderApp(role: UserRole, ui: ReactNode | null, url = '/properties') {
  const root = createRootRoute({ component: () => <Outlet /> })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: () => <Outlet /> })
  const list = createRoute({
    getParentRoute: () => app,
    path: 'properties/',
    validateSearch: validatePropertySearch,
    component: ui ? () => <>{ui}</> : PropertiesPage,
  })
  const detail = createRoute({
    getParentRoute: () => app,
    path: 'properties/$id',
    component: () => <p>ficha abierta</p>,
  })
  const edit = createRoute({
    getParentRoute: () => app,
    path: 'properties/$id/edit',
    component: () => <p>formulario</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([list, detail, edit])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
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

// Floating UI en happy-dom (todo mide 0 px) puede marcar el menú como oculto: se lee el DOM.
const optionsOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[role^="menuitem"]')].map((el) => el.textContent)
const menuItem = (menu: HTMLElement, name: string) => {
  const el = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
    (x) => x.textContent === name,
  )
  if (!el) throw new Error(`sin la opción «${name}»`)
  return el
}
const cardOf = (title: string) => screen.getByRole('heading', { name: title }).closest('article')

async function cardMenus(role: UserRole, over: Partial<PropertyListItem> = {}) {
  const p = item(over)
  await renderApp(role, <PropertyCard property={p} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: `Acciones de ${p.title}` }))
  const dots = optionsOf(await screen.findByRole('menu'))
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  const card = cardOf(p.title)
  if (!card) throw new Error('sin tarjeta')
  expect(fireEvent.contextMenu(card, { clientX: 30, clientY: 30 })).toBe(false)
  const context = optionsOf(await screen.findByRole('menu'))
  cleanup()
  return { dots, context }
}

async function detailMenu(role: UserRole, over: Partial<PropertyListItem> = {}) {
  await renderApp(role, <PropertyActions property={item(over)} />)
  const more = screen.queryByRole('button', { name: 'Más acciones' })
  if (!more) {
    cleanup()
    return null
  }
  await userEvent.click(more)
  const options = optionsOf(await screen.findByRole('menu'))
  cleanup()
  return options
}

const PORTAL = ['Ver en el portal', 'Copiar enlace del portal']
const STATUSES = ['Activa', 'Reservada', 'Inactiva', 'Vendida', 'Arrendada']

describe('mismas opciones en la ficha, el «⋯» y el clic derecho', () => {
  it('administrador: todo, y la tarjeta suma «Abrir en otra pestaña»', async () => {
    const { dots, context } = await cardMenus('admin')
    const detail = await detailMenu('admin')
    expect(detail).toEqual(['Editar', 'Duplicar', 'Destacar', ...PORTAL, ...STATUSES, 'Eliminar'])
    expect(dots).toEqual(['Abrir en otra pestaña', ...(detail ?? [])])
    expect(context).toEqual(dots)
  })

  it('asesor: sin «Eliminar» (solo el administrador borra)', async () => {
    const { dots, context } = await cardMenus('agent')
    expect(dots).toEqual([
      'Abrir en otra pestaña',
      'Editar',
      'Duplicar',
      'Destacar',
      ...PORTAL,
      ...STATUSES,
    ])
    expect(context).toEqual(dots)
    expect(await detailMenu('agent')).toEqual(dots.slice(1))
  })

  it('solo lectura: nada que modifique; solo abrir y el portal', async () => {
    const { dots, context } = await cardMenus('read_only')
    expect(dots).toEqual(['Abrir en otra pestaña', ...PORTAL])
    expect(context).toEqual(dots)
    expect(await detailMenu('read_only')).toEqual(PORTAL)
  })

  it('fuera del portal (inactiva u oculta) no ofrece verla ni copiar su enlace', async () => {
    const inactive = await cardMenus('read_only', { status: 'inactive' })
    expect(inactive.dots).toEqual(['Abrir en otra pestaña'])
    expect(await detailMenu('read_only', { status: 'inactive' })).toBeNull()
    const hidden = await cardMenus('agent', {
      moderation: { status: 'hidden', reason: 'x', flags: [], moderatedAt: null, blockedMedia: [] },
    })
    expect(hidden.dots).not.toContain('Ver en el portal')
  })

  it('enlaces reales: otra pestaña y el portal con el slug de la inmobiliaria', async () => {
    const p = item()
    await renderApp('admin', <PropertyCard property={p} />)
    fireEvent.contextMenu(cardOf(p.title) as HTMLElement, { clientX: 5, clientY: 5 })
    const menu = await screen.findByRole('menu')
    const tab = menuItem(menu, 'Abrir en otra pestaña')
    expect(tab.getAttribute('href')).toBe(`/properties/${p.id}`)
    expect(tab.getAttribute('target')).toBe('_blank')
    const portal = menuItem(menu, 'Ver en el portal')
    expect(portal.getAttribute('href')).toBe(`${window.location.origin}/p/sol/propiedades/${p.id}`)
    expect(portal.getAttribute('rel')).toContain('noopener')
  })
})

describe('el menú en el listado', () => {
  const url = `/properties?q=${encodeURIComponent(base.title)}`

  it('el «⋯» y el clic derecho no abren la ficha', async () => {
    const router = await renderApp('agent', null, url)
    await userEvent.click(await screen.findByRole('button', { name: `Acciones de ${base.title}` }))
    await screen.findByRole('menu')
    await userEvent.keyboard('{Escape}')
    fireEvent.contextMenu(cardOf(base.title) as HTMLElement, { clientX: 5, clientY: 5 })
    await screen.findByRole('menu')
    expect(router.state.location.pathname).toBe('/properties')
    expect(screen.queryByText('ficha abierta')).toBeNull()
  })

  it('Destacar desde el clic derecho cambia la tarjeta al instante', async () => {
    await renderApp('agent', null, url)
    const card = (await screen.findByRole('heading', { name: base.title })).closest('article')
    if (!card) throw new Error('sin tarjeta')
    expect(within(card).queryByText('Destacada')).toBeNull()
    fireEvent.contextMenu(card, { clientX: 5, clientY: 5 })
    fireEvent.click(menuItem(await screen.findByRole('menu'), 'Destacar'))
    // Optimista: antes de que responda la API (el mock tarda 450 ms).
    await waitFor(() => expect(within(card).getByText('Destacada')).toBeTruthy(), { timeout: 300 })
  })

  it('teclado: Mayús+F10 sobre el título enfocado abre el mismo menú', async () => {
    await renderApp('agent', null, url)
    const link = await screen.findByRole('link', { name: base.title })
    link.focus()
    fireEvent.keyDown(link, { key: 'F10', shiftKey: true })
    expect(optionsOf(await screen.findByRole('menu'))).toContain('Editar')
  })

  it('vista de tabla: «⋯» y clic derecho en la fila', async () => {
    await renderApp('agent', null, `${url}&view=table`)
    // Ya destacada por la prueba anterior: el nombre del enlace lleva «Destacada» delante.
    const link = await screen.findByRole('link', { name: new RegExp(base.title) })
    const row = link.closest('tr')
    if (!row) throw new Error('sin fila')
    expect(fireEvent.contextMenu(row, { clientX: 5, clientY: 5 })).toBe(false)
    const fromRow = optionsOf(await screen.findByRole('menu'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await userEvent.click(within(row).getByRole('button', { name: `Acciones de ${base.title}` }))
    expect(optionsOf(await screen.findByRole('menu'))).toEqual(fromRow)
    expect(fromRow).not.toContain('Eliminar')
  })
  // Al final: el mock borra la propiedad de los datos de ejemplo.
  it('Eliminar pide confirmación y quita la propiedad', async () => {
    await renderApp('admin', null, url)
    const card = (await screen.findByRole('heading', { name: base.title })).closest('article')
    if (!card) throw new Error('sin tarjeta')
    fireEvent.contextMenu(card, { clientX: 5, clientY: 5 })
    fireEvent.click(menuItem(await screen.findByRole('menu'), 'Eliminar'))
    const dialog = await screen.findByRole('dialog', { name: '¿Eliminar esta propiedad?' })
    expect(card.isConnected).toBe(true)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Eliminar' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: base.title })).toBeNull(), {
      timeout: 3000,
    })
  })
})
