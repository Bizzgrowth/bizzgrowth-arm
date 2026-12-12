import type { UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { THEME_STORAGE_KEY } from '@/lib/theme'
import { AppLayout } from '../../../src/features/shell/app-layout'
import { setShortcutsOpen } from '../../../src/features/shell/shortcuts-dialog'
import { SIDEBAR_WIDTH } from '../../../src/features/shell/sidebar-classes'
import { useSidebarCollapsed } from '../../../src/features/shell/use-sidebar-state'
import { createTestQueryClient, makeSession } from '../../support/utils'

// Estado de módulo compartido entre pruebas: sidebar expandido y diálogo de atajos cerrado.
beforeEach(() => {
  const { result, unmount } = renderHook(() => useSidebarCollapsed())
  act(() => result.current.setCollapsed(false))
  unmount()
  act(() => setShortcutsOpen(false))
})

async function renderApp(role: UserRole = 'admin', path = '/dashboard') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_app',
    component: AppLayout,
  })
  const page = (title: string) => () => <h1>{title}</h1>
  const children = [
    ['/dashboard', 'Inicio'],
    ['/properties', 'Propiedades'],
    ['/settings', 'Configuración'],
    ['/mi-cuenta', 'Mi cuenta'],
  ].map(([p, t]) =>
    createRoute({
      getParentRoute: () => appRoute,
      path: p as string,
      component: page(t as string),
    }),
  )
  const router = createRouter({
    routeTree: rootRoute.addChildren([appRoute.addChildren(children)]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1 })
  return { ...utils, router }
}

const aside = () => screen.getByRole('complementary', { name: 'Barra lateral' })

describe('Sidebar contraíble', () => {
  beforeEach(() => localStorage.clear())

  it('expandido: ancho completo, etiquetas visibles y sin tooltips', async () => {
    await renderApp()
    expect(aside().dataset.collapsed).toBe('false')
    expect(aside().style.width).toBe(SIDEBAR_WIDTH.expanded)
    const link = within(aside()).getByRole('link', { name: 'Propiedades' })
    // Geometría: ítem de 40 px de alto con caja de icono fija de 40 px a la izquierda.
    expect(link.className).toContain('h-10')
    expect(link.className).toContain('w-full')
    expect(link.firstElementChild?.className).toContain('size-10')
    expect(link.getAttribute('aria-label')).toBeNull()
  })

  it('el botón superior contrae: ancho de iconos, ítems cuadrados con nombre accesible y persistencia', async () => {
    await renderApp()
    const toggle = within(aside()).getByRole('button', { name: 'Contraer menú' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await userEvent.click(toggle)
    expect(aside().dataset.collapsed).toBe('true')
    expect(aside().style.width).toBe(SIDEBAR_WIDTH.collapsed)
    expect(localStorage.getItem('inmo-sidebar-collapsed')).toBe('1')
    // Con el sidebar de 4rem y padding de 12 px, cada ítem es un cuadrado de 40×40 (h-10 + w-full
    // de una columna `minmax(0,1fr)`, sin que las etiquetas ensanchen la rejilla).
    const nav = within(aside()).getByRole('navigation')
    expect(nav.className).toContain('grid-cols-1')
    const link = within(aside()).getByRole('link', { name: 'Propiedades' })
    expect(link.getAttribute('aria-label')).toBe('Propiedades')
    expect(link.className).toContain('overflow-hidden')
    // El contenedor recorta (clip) en vez de ser desplazable: el foco nunca lo "corre".
    expect(aside().className).toContain('overflow-clip')
    expect(within(aside()).getByRole('button', { name: 'Expandir menú' })).toBeTruthy()
  })

  it('con el sidebar contraído el foco muestra el tooltip con el nombre del módulo', async () => {
    await renderApp()
    await userEvent.click(within(aside()).getByRole('button', { name: 'Contraer menú' }))
    act(() => within(aside()).getByRole('link', { name: 'Leads' }).focus())
    expect(await screen.findByRole('tooltip', { name: 'Leads' })).toBeTruthy()
  })

  it('al contraer no quedan nombres flotando del hover de cuando estaba expandido', async () => {
    await renderApp()
    // Expandido: el mouse y el foco pasan por varios módulos (los tooltips no se muestran).
    for (const name of ['Leads', 'Citas', 'Propiedades']) {
      const link = within(aside()).getByRole('link', { name })
      fireEvent.pointerMove(link)
      act(() => link.focus())
    }
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await userEvent.click(within(aside()).getByRole('button', { name: 'Contraer menú' }))
    expect(aside().dataset.collapsed).toBe('true')
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryAllByRole('tooltip')).toHaveLength(0)
  })

  it('Ctrl/⌘ + B alterna el sidebar', async () => {
    await renderApp()
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
    expect(aside().dataset.collapsed).toBe('true')
    fireEvent.keyDown(window, { key: 'B', metaKey: true })
    expect(aside().dataset.collapsed).toBe('false')
  })

  it('Configuración va abajo (después de Monitor) junto a la tarjeta de cuenta', async () => {
    await renderApp()
    const links = within(aside())
      .getAllByRole('link')
      .map((l) => l.getAttribute('aria-label') ?? l.textContent?.trim())
    const monitor = links.findIndex((l) => l?.includes('Monitor'))
    const settings = links.findIndex((l) => l?.includes('Configuración'))
    expect(monitor).toBeGreaterThan(-1)
    expect(settings).toBeGreaterThan(monitor)
    expect(within(aside()).queryByRole('link', { name: /Facturación/ })).toBeNull()
  })

  it('un agente no ve Monitor', async () => {
    await renderApp('agent')
    expect(within(aside()).queryByRole('link', { name: /Monitor/ })).toBeNull()
  })

  it('read_only ve la operación (sin Monitor) con la misma matriz que la API', async () => {
    await renderApp('read_only')
    for (const name of [
      /Dashboard/,
      /Propiedades/,
      /Leads/,
      /Escalaciones/,
      /Citas/,
      /Propietarios/,
    ]) {
      expect(within(aside()).getByRole('link', { name })).toBeTruthy()
    }
    expect(within(aside()).queryByRole('link', { name: /Monitor/ })).toBeNull()
    // Configuración, Conectores y Empleado IA no tienen secciones para solo lectura.
    for (const name of [/Configuración/, /Conectores/, /Empleado IA/]) {
      expect(within(aside()).queryByRole('link', { name })).toBeNull()
    }
  })

  it('«Conectores» va en Sistema, entre Empleado IA y Monitor (admin y asesor)', async () => {
    await renderApp()
    const links = within(aside())
      .getAllByRole('link')
      .map((l) => l.getAttribute('aria-label') ?? l.textContent?.trim())
    const ia = links.findIndex((l) => l?.includes('Empleado IA'))
    const connectors = links.findIndex((l) => l?.includes('Conectores'))
    expect(ia).toBeGreaterThan(-1)
    expect(connectors).toBe(ia + 1)
    expect(
      within(aside())
        .getByRole('link', { name: /Conectores/ })
        .getAttribute('href'),
    ).toBe('/conectores')
  })
})

describe('Menú de cuenta', () => {
  it('la tarjeta muestra nombre, rol y tenant; el menú tiene las 4 acciones', async () => {
    await renderApp()
    const card = within(aside()).getByRole('button', { name: /Cuenta de Ana Gómez/ })
    expect(card.textContent).toContain('Ana Gómez')
    expect(card.textContent).toContain('Admin')
    expect(card.textContent).toContain('Inmobiliaria Sol')
    await userEvent.click(card)
    const menu = await screen.findByRole('menu')
    for (const name of [/Mi cuenta/, /Apariencia/, /Atajos de teclado/, /Cerrar sesión/]) {
      expect(within(menu).getByRole('menuitem', { name })).toBeTruthy()
    }
    // Menú NO modal: no bloquea el scroll del documento.
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false)
  })

  it('Apariencia cambia el tema (claro/oscuro/sistema)', async () => {
    await renderApp()
    await userEvent.click(within(aside()).getByRole('button', { name: /Cuenta de/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Apariencia/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Oscuro/ }))
    await waitFor(() => expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark'))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    act(() => document.documentElement.classList.remove('dark'))
  })

  it('"Atajos de teclado" abre el diálogo de atajos; "?" también', async () => {
    await renderApp()
    await userEvent.click(within(aside()).getByRole('button', { name: /Cuenta de/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Atajos de teclado/ }))
    expect(await screen.findByRole('dialog', { name: /Atajos de teclado/ })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.keyDown(window, { key: '?' })
    expect(await screen.findByRole('dialog', { name: /Atajos de teclado/ })).toBeTruthy()
  })

  it('"Mi cuenta" lleva a Mi cuenta › Perfil (fuera de Configuración)', async () => {
    const { router } = await renderApp()
    await userEvent.click(within(aside()).getByRole('button', { name: /Cuenta de/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Mi cuenta/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/mi-cuenta'))
    expect(router.state.location.search).toEqual({ tab: 'profile' })
  })

  it('la barra superior ya no tiene menú de usuario', async () => {
    await renderApp()
    const banner = screen.getByRole('banner')
    expect(within(banner).queryByRole('button', { name: /Cuenta de|Menú de usuario/ })).toBeNull()
    expect(
      within(banner).getAllByRole('button', { name: /Abrir búsqueda/ }).length,
    ).toBeGreaterThan(0)
  })
})

describe('Layout sin scroll del documento', () => {
  it('el contenido se desplaza en #app-scroll (el documento no hace scroll)', async () => {
    await renderApp()
    const shell = document.querySelector('[data-app-shell]')
    expect(shell?.className).toContain('h-dvh')
    expect(shell?.className).toContain('overflow-hidden')
    const scroller = document.getElementById('app-scroll')
    expect(scroller?.className).toContain('overflow-y-auto')
    expect(scroller?.contains(document.getElementById('contenido'))).toBe(true)
  })
})
