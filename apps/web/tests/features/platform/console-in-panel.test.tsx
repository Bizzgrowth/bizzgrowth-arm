import type { AuthSession, PlatformOverview } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { createAppRouter } from '@/router'
import { useSidebarCollapsed } from '../../../src/features/shell/use-sidebar-state'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * Queja del usuario (la consola abría "otra pantalla diferente"): la consola de plataforma
 * vive DENTRO del panel, como los demás módulos. Con el árbol de rutas REAL:
 *  - Mismas URLs (`/plataforma/solicitudes|inmobiliarias|moderacion|auditoria`) con el menú
 *    lateral y la cabecera del panel; migas «Plataforma › <sección>»; el ítem del grupo
 *    «Plataforma» queda activo (y cambia al navegar sin recargar el panel).
 *  - Sin la barra propia de la consola ni «Volver al panel».
 *  - Guarda intacta: sin sesión → /login; usuario de inmobiliaria → la MISMA 404 (sin el
 *    panel); superadministrador sin 2FA → /security-setup.
 */

const ME = {
  userId: '11111111-1111-4111-8111-111111111111',
  email: 'root@plataforma.test',
  fullName: 'Root Plataforma',
  role: 'superadmin',
  permissions: ['platform:session'],
}
const OVERVIEW: PlatformOverview = {
  requests: { new: 3, contacted: 0, approved: 0, rejected: 0 },
  tenants: { total: 2, active: 2, suspended: 0, inPortal: 1 },
  moderation: { pendingProperties: 1, mediaInReview: 1 },
}
const empty = {
  success: true,
  data: { items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 },
}

const server = setupServer(
  http.get(`${API_BASE}/platform/me`, () => HttpResponse.json({ success: true, data: ME })),
  http.get(`${API_BASE}/platform/overview`, () =>
    HttpResponse.json({ success: true, data: OVERVIEW }),
  ),
  http.get(`${API_BASE}/platform/partner-requests`, () => HttpResponse.json(empty)),
  http.get(`${API_BASE}/platform/tenants`, () => HttpResponse.json(empty)),
  http.get(`${API_BASE}/platform/audit-log`, () => HttpResponse.json(empty)),
  http.get(`${API_BASE}/platform/moderation/properties`, () => HttpResponse.json(empty)),
  http.get(`${API_BASE}/platform/moderation/media`, () => HttpResponse.json(empty)),
  // El resto del panel (banners, precarga de módulos): sin datos.
  http.all(`${API_BASE}/*`, () =>
    HttpResponse.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
      { status: 404 },
    ),
  ),
)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

beforeEach(() => {
  const { result, unmount } = renderHook(() => useSidebarCollapsed())
  act(() => result.current.setCollapsed(false))
  unmount()
})

const superadmin = (extra: { mfaSetupRequired?: boolean } = {}): AuthSession => {
  const s = makeSession('admin')
  return {
    ...s,
    user: { ...s.user, platformAdmin: true, twoFactorEnabled: true },
    session: { ...s.session, ...extra },
  }
}

async function renderAt(path: string, session: AuthSession | null) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, session)
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [path] }))
  await router.load()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { router, view }
}

const aside = () => screen.getByRole('complementary', { name: 'Barra lateral' })
const platformGroup = () => within(aside()).getByRole('list', { name: 'Plataforma' })
const crumbs = () => screen.getByRole('navigation', { name: 'Ruta de navegación' })

// Árbol real con sus chunks diferidos: holgura para una máquina cargada.
describe('consola de plataforma dentro del panel', { timeout: 45_000 }, () => {
  it.each([
    ['/plataforma/solicitudes', 'Solicitudes', 'Solicitudes de inmobiliarias'],
    ['/plataforma/inmobiliarias', 'Inmobiliarias', 'Inmobiliarias'],
    ['/plataforma/moderacion', 'Moderación', null],
    ['/plataforma/auditoria', 'Auditoría', null],
  ] as const)(
    '%s: mismo panel (menú lateral + cabecera), migas y menú activo',
    async (path, label, heading) => {
      const { router } = await renderAt(path, superadmin())
      expect(router.state.location.pathname).toBe(path)
      // Shell del panel: menú lateral, cabecera con búsqueda y contenido principal.
      expect(await screen.findByRole('complementary', { name: 'Barra lateral' })).toBeTruthy()
      expect(document.querySelector('[data-app-shell]')).not.toBeNull()
      expect(screen.getByRole('button', { name: /Buscar/ })).toBeTruthy()
      // Migas «Plataforma › <sección>» (Plataforma sin enlace: no es una página).
      await waitFor(() => expect(within(crumbs()).getByText(label)).toBeTruthy())
      expect(within(crumbs()).getByText('Plataforma').closest('a')).toBeNull()
      expect(within(crumbs()).getByText(label).getAttribute('aria-current')).toBe('page')
      // Ítem activo del grupo «Plataforma» (el resto no).
      const active = within(platformGroup())
        .getAllByRole('link')
        .filter((l) => l.getAttribute('data-status') === 'active')
      expect(active.map((l) => l.getAttribute('href'))).toEqual([path])
      // Nada de la consola aparte: ni su barra de secciones ni «Volver al panel».
      expect(screen.queryByRole('navigation', { name: 'Secciones de la consola' })).toBeNull()
      expect(screen.queryByRole('link', { name: /Volver al panel/ })).toBeNull()
      if (heading) {
        expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy()
      }
    },
  )

  it('navegar entre secciones cambia solo el contenido (el menú lateral es el mismo)', async () => {
    const { router } = await renderAt('/plataforma/solicitudes', superadmin())
    const sidebar = await screen.findByRole('complementary', { name: 'Barra lateral' })
    await screen.findByRole('heading', { level: 1, name: 'Solicitudes de inmobiliarias' })
    await userEvent.click(within(platformGroup()).getByRole('link', { name: /^Inmobiliarias/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/plataforma/inmobiliarias'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Inmobiliarias' })).toBeTruthy()
    // Mismo nodo: el panel no se volvió a montar.
    expect(aside()).toBe(sidebar)
    await waitFor(() =>
      expect(
        within(platformGroup())
          .getByRole('link', { name: /^Inmobiliarias/ })
          .getAttribute('data-status'),
      ).toBe('active'),
    )
    // Y de vuelta a un módulo de la inmobiliaria, sin salir del panel.
    await userEvent.click(within(aside()).getByRole('link', { name: 'Propiedades' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/properties'))
    expect(aside()).toBe(sidebar)
  })

  it('/plataforma lleva a las solicitudes', async () => {
    const { router } = await renderAt('/plataforma', superadmin())
    expect(router.state.location.pathname).toBe('/plataforma/solicitudes')
  })

  it('guarda: sin sesión → /login con regreso', async () => {
    const { router } = await renderAt('/plataforma/moderacion', null)
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toMatchObject({ redirect: '/plataforma/moderacion' })
  })

  it('guarda: usuario de inmobiliaria → la MISMA 404 de una ruta inexistente, sin el panel', async () => {
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      const { router, view } = await renderAt('/plataforma/solicitudes', makeSession(role))
      expect(router.state.location.pathname, role).toBe('/plataforma/solicitudes')
      expect(
        await screen.findByRole('heading', { name: 'Esta dirección no existe' }, { timeout: 5000 }),
        role,
      ).toBeTruthy()
      expect(screen.queryByRole('complementary', { name: 'Barra lateral' })).toBeNull()
      view.unmount()
    }
  })

  it('guarda: superadministrador sin 2FA → /security-setup', async () => {
    const { router } = await renderAt(
      '/plataforma/solicitudes',
      superadmin({ mfaSetupRequired: true }),
    )
    expect(router.state.location.pathname).toBe('/security-setup')
  })
})
