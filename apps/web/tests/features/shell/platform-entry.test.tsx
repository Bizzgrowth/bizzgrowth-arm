import type { AuthSession, PlatformOverview, UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { AppLayout } from '../../../src/features/shell/app-layout'
import CommandPalette from '../../../src/features/shell/command-palette'
import { setShortcutsOpen } from '../../../src/features/shell/shortcuts-dialog'
import {
  moderationAlerts,
  usePlatformConsole,
} from '../../../src/features/shell/use-platform-console'
import { useSidebarCollapsed } from '../../../src/features/shell/use-sidebar-state'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/*
 * Consola de plataforma desde el panel: el superadministrador ve el grupo «Plataforma» al
 * final del menú lateral (y en el móvil) con sus 5 secciones y los contadores (solicitudes
 * nuevas, alertas de moderación), la entrada en el menú de la cuenta y en la paleta. Ninguna
 * otra cuenta la ve ni pregunta a la API. Además, «Importar» en el menú para `imports:manage`.
 */

const overview = (requests: number, moderation: [number, number]): PlatformOverview => ({
  requests: { new: requests, contacted: 1, approved: 2, rejected: 0 },
  tenants: { total: 3, active: 3, suspended: 0, inPortal: 2 },
  moderation: { pendingProperties: moderation[0], mediaInReview: moderation[1] },
})

let counts: { requests: number; moderation: [number, number] } = {
  requests: 3,
  moderation: [1, 1],
}
const overviewCalls: string[] = []
const server = setupServer(
  http.get(`${API_BASE}/platform/overview`, ({ request }) => {
    overviewCalls.push(request.url)
    return HttpResponse.json({
      success: true,
      data: overview(counts.requests, counts.moderation),
    })
  }),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  overviewCalls.length = 0
  counts = { requests: 3, moderation: [1, 1] }
})
afterAll(() => server.close())

beforeEach(() => {
  const { result, unmount } = renderHook(() => useSidebarCollapsed())
  act(() => result.current.setCollapsed(false))
  unmount()
  act(() => setShortcutsOpen(false))
})

function superadmin(extra: { mfaSetupRequired?: boolean } = {}): AuthSession {
  const s = makeSession('admin')
  return {
    ...s,
    user: { ...s.user, platformAdmin: true, twoFactorEnabled: !extra.mfaSetupRequired },
    session: { ...s.session, ...extra },
  }
}

async function renderApp(session: AuthSession) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, session)
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_app',
    component: AppLayout,
  })
  const page = (path: string, title: string, parent: typeof rootRoute | typeof appRoute) =>
    createRoute({ getParentRoute: () => parent, path, component: () => <h1>{title}</h1> })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      appRoute.addChildren([page('/dashboard', 'Inicio', appRoute)]),
      page('/plataforma/solicitudes', 'Solicitudes', rootRoute),
      page('/plataforma/moderacion', 'Moderación', rootRoute),
    ]),
    history: createMemoryHistory({ initialEntries: ['/dashboard'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1, name: 'Inicio' })
  return { router, queryClient }
}

/** Nombres accesibles con el sidebar expandido: texto visible + contador para lectores. */
const SOLICITUDES = /^Solicitudes\s*,\s*3 solicitudes nuevas$/
const MODERACION = /^Moderación\s*,\s*2 alertas sin revisar$/
const aside = () => screen.getByRole('complementary', { name: 'Barra lateral' })
const platformGroup = (root: HTMLElement) => within(root).getByRole('list', { name: 'Plataforma' })

describe('menú lateral', () => {
  it('superadministrador: grupo «Plataforma» al final con las 5 secciones y sus contadores', async () => {
    const { router } = await renderApp(superadmin())
    const requests = await within(aside()).findByRole('link', { name: SOLICITUDES })
    const group = platformGroup(aside())
    expect(
      within(group)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual([
      '/plataforma/solicitudes',
      '/plataforma/inmobiliarias',
      '/plataforma/moderacion',
      '/plataforma/ia',
      '/plataforma/auditoria',
    ])
    expect(requests.querySelector('[data-nav-badge]')?.textContent).toContain('3')
    const moderation = within(group).getByRole('link', { name: MODERACION })
    expect(moderation.querySelector('[data-nav-badge]')?.textContent).toContain('2')
    // Sin contador en las secciones que no lo tienen.
    expect(
      within(group).getByRole('link', { name: 'Inmobiliarias' }).querySelector('[data-nav-badge]'),
    ).toBeNull()
    // Último grupo de la navegación (después de Monitor).
    const titles = within(aside())
      .getByRole('navigation')
      .querySelectorAll('[data-nav-group-title]')
    expect(titles[titles.length - 1]?.textContent).toBe('Plataforma')
    const links = within(aside()).getAllByRole('link')
    expect(links.indexOf(requests)).toBeGreaterThan(
      links.findIndex((l) => l.textContent?.includes('Monitor')),
    )
    await userEvent.click(moderation)
    await waitFor(() => expect(router.state.location.pathname).toBe('/plataforma/moderacion'))
  })

  it('sin pendientes: las secciones siguen visibles, sin contadores', async () => {
    counts = { requests: 0, moderation: [0, 0] }
    await renderApp(superadmin())
    await waitFor(() => expect(overviewCalls.length).toBe(1))
    const group = platformGroup(aside())
    expect(within(group).getByRole('link', { name: 'Solicitudes' })).toBeTruthy()
    expect(group.querySelector('[data-nav-badge]')).toBeNull()
  })

  it('contraído: punto sobre el icono y el contador en el nombre accesible', async () => {
    await renderApp(superadmin())
    await within(aside()).findByRole('link', { name: SOLICITUDES })
    await userEvent.click(within(aside()).getByRole('button', { name: 'Contraer menú' }))
    const link = within(aside()).getByRole('link', { name: 'Solicitudes · 3 solicitudes nuevas' })
    expect(link.querySelector('[data-nav-badge-dot]')).not.toBeNull()
    expect(
      within(aside()).getByRole('link', { name: 'Moderación · 2 alertas sin revisar' }),
    ).toBeTruthy()
  })

  it.each<UserRole>(['admin', 'agent', 'read_only'])(
    '%s de inmobiliaria: sin grupo «Plataforma» y sin preguntar a la API',
    async (role) => {
      await renderApp(makeSession(role))
      expect(within(aside()).queryByRole('list', { name: 'Plataforma' })).toBeNull()
      expect(within(aside()).queryByRole('link', { name: /Solicitudes|Auditoría/ })).toBeNull()
      await new Promise((r) => setTimeout(r, 50))
      expect(overviewCalls).toEqual([])
    },
  )
})

describe('Importar en el menú lateral', () => {
  it.each<[UserRole, boolean]>([
    ['admin', true],
    ['agent', true],
    ['read_only', false],
  ])('%s: «Importar» visible = %s (permiso imports:manage)', async (role, visible) => {
    await renderApp(makeSession(role))
    const link = within(aside()).queryByRole('link', { name: 'Importar' })
    expect(link !== null).toBe(visible)
    if (link) expect(link.getAttribute('href')).toBe('/imports')
  })
})

describe('menú móvil y menú de la cuenta', () => {
  it('el botón de menú avisa de los pendientes y el drawer tiene el grupo', async () => {
    await renderApp(superadmin())
    const menuButton = await screen.findByRole('button', {
      name: 'Abrir menú · 3 solicitudes nuevas · 2 alertas sin revisar',
    })
    await userEvent.click(menuButton)
    const drawer = await screen.findByRole('dialog', { name: 'Menú principal' })
    const group = platformGroup(drawer)
    expect(within(group).getByRole('link', { name: SOLICITUDES })).toBeTruthy()
    expect(within(group).getAllByRole('link')).toHaveLength(5)
  })

  it('menú de la cuenta: insignia de superadministrador y «Consola de plataforma» con contador', async () => {
    await renderApp(superadmin())
    await within(aside()).findByRole('link', { name: SOLICITUDES })
    await userEvent.click(within(aside()).getByRole('button', { name: /Cuenta de/ }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('Superadmin')).toBeTruthy()
    const item = within(menu).getByRole('menuitem', { name: /Consola de plataforma/ })
    expect(item.getAttribute('href')).toBe('/plataforma/solicitudes')
    expect(item.textContent).toContain('3 solicitudes nuevas')
  })

  it('admin normal: el menú de la cuenta no la tiene', async () => {
    await renderApp(makeSession('admin'))
    await userEvent.click(within(aside()).getByRole('button', { name: /Cuenta de/ }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).queryByRole('menuitem', { name: /Consola de plataforma/ })).toBeNull()
    expect(within(menu).queryByText('Superadmin')).toBeNull()
    expect(screen.getByRole('button', { name: 'Abrir menú' })).toBeTruthy()
  })
})

describe('paleta de comandos', () => {
  async function renderPalette(session: AuthSession) {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, session)
    await renderWithRouter(<CommandPalette open onOpenChange={vi.fn()} />, { queryClient })
    return { input: await screen.findByRole('combobox'), user: userEvent.setup() }
  }

  it('superadministrador: grupo «Plataforma» con las 5 secciones y sus contadores', async () => {
    const { input, user } = await renderPalette(superadmin())
    const requests = await screen.findByRole('option', { name: /Plataforma › Solicitudes/ })
    await waitFor(() => expect(requests.textContent).toContain('3 solicitudes nuevas'))
    expect(screen.getByRole('option', { name: /Plataforma › Moderación/ }).textContent).toContain(
      '2 alertas sin revisar',
    )
    for (const name of [
      /Plataforma › Inmobiliarias/,
      /Plataforma › IA/,
      /Plataforma › Auditoría/,
    ]) {
      expect(screen.getByRole('option', { name })).toBeTruthy()
    }
    await user.type(input, 'audit')
    expect(await screen.findByRole('option', { name: /Plataforma › Auditoría/ })).toBeTruthy()
  })

  it('admin normal: ninguna sección de la consola, aunque la busque', async () => {
    const { input, user } = await renderPalette(makeSession('admin'))
    expect(screen.queryByRole('option', { name: /Plataforma ›/ })).toBeNull()
    expect(screen.getByRole('option', { name: /Importar/ })).toBeTruthy()
    await user.type(input, 'plataforma')
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('option', { name: /Plataforma ›/ })).toBeNull()
    expect(overviewCalls).toEqual([])
  })
})

describe('usePlatformConsole', () => {
  const wrapper = (session: AuthSession) => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, session)
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  }

  it('superadministrador con la 2FA pendiente: visible, sin pedir los conteos (serían 403)', async () => {
    const { result } = renderHook(() => usePlatformConsole(), {
      wrapper: wrapper(superadmin({ mfaSetupRequired: true })),
    })
    expect(result.current).toEqual({ visible: true, requests: 0, moderation: 0 })
    await new Promise((r) => setTimeout(r, 50))
    expect(overviewCalls).toEqual([])
  })

  it('si la consola responde error, sin contadores (nunca rompe el panel)', async () => {
    server.use(
      http.get(`${API_BASE}/platform/overview`, () =>
        HttpResponse.json(
          { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
          { status: 404 },
        ),
      ),
    )
    const { result } = renderHook(() => usePlatformConsole(), { wrapper: wrapper(superadmin()) })
    await new Promise((r) => setTimeout(r, 50))
    expect(result.current).toEqual({ visible: true, requests: 0, moderation: 0 })
  })

  it('alertas de moderación = propiedades + archivos en revisión (hasta el conteo de)', () => {
    expect(moderationAlerts(overview(0, [2, 5]))).toBe(7)
    expect(moderationAlerts(undefined)).toBe(0)
  })
})
