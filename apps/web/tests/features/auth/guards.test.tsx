import type { QueryClient } from '@tanstack/react-query'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  isNotFound,
  Outlet,
  RouterProvider,
  rootRouteId,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { createAppRouter } from '@/router'
import {
  redirectIfAuthenticated,
  requirePermission,
  requireSession,
} from '../../../src/features/auth/guards'
import { createTestQueryClient, makeSession } from '../../support/utils'

/** Árbol mínimo con las mismas guardas que la app. */
function buildRouter(queryClient: QueryClient, initial: string) {
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: () => <Outlet />,
  })
  const auth = createRoute({
    getParentRoute: () => root,
    id: '_auth',
    validateSearch: (s: Record<string, unknown>): { redirect?: string } =>
      typeof s.redirect === 'string' ? { redirect: s.redirect } : {},
    beforeLoad: ({ context, search }) => redirectIfAuthenticated({ context, search }),
  })
  const login = createRoute({ getParentRoute: () => auth, path: '/login' })
  const app = createRoute({
    getParentRoute: () => root,
    id: '_app',
    beforeLoad: ({ context, location }) => requireSession({ context, location }),
  })
  const dashboard = createRoute({ getParentRoute: () => app, path: '/dashboard' })
  const leads = createRoute({ getParentRoute: () => app, path: '/leads' })
  const monitor = createRoute({
    getParentRoute: () => app,
    path: '/monitor',
    beforeLoad: ({ context }) => requirePermission(context.session, 'monitor:view'),
  })
  return createRouter({
    routeTree: root.addChildren([
      auth.addChildren([login]),
      app.addChildren([dashboard, leads, monitor]),
    ]),
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [initial] }),
  })
}

/** La ruta no permitida lanza `notFound` a la raíz: misma 404 (sin layout) que una inexistente. */
function notFoundAtRoot(router: {
  state: { matches: readonly { routeId: string; error?: unknown }[] }
}) {
  const root = router.state.matches[0]
  return root?.routeId === rootRouteId && isNotFound(root.error)
}

async function load(initial: string, session: ReturnType<typeof makeSession> | null) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, session)
  const router = buildRouter(queryClient, initial)
  await router.load()
  return router
}

async function landing(initial: string, session: ReturnType<typeof makeSession> | null) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, session)
  const router = buildRouter(queryClient, initial)
  await router.load()
  return router.state.location
}

describe('guardas de ruta', () => {
  it('sin sesión, una ruta protegida redirige a /login conservando el destino', async () => {
    const loc = await landing('/leads?stage=new', null)
    expect(loc.pathname).toBe('/login')
    expect(loc.search).toEqual({ redirect: '/leads?stage=new' })
  })

  it('con sesión, /login redirige al dashboard', async () => {
    const loc = await landing('/login', makeSession('agent'))
    expect(loc.pathname).toBe('/dashboard')
  })

  it('con sesión, /login respeta ?redirect interno', async () => {
    const loc = await landing('/login?redirect=%2Fleads', makeSession('agent'))
    expect(loc.pathname).toBe('/leads')
  })

  it('ignora redirecciones externas (open redirect)', async () => {
    const loc = await landing('/login?redirect=%2F%2Fevil.example', makeSession('agent'))
    expect(loc.pathname).toBe('/dashboard')
  })

  it('con sesión, la ruta protegida carga', async () => {
    const loc = await landing('/leads', makeSession('read_only'))
    expect(loc.pathname).toBe('/leads')
  })

  it('Monitor solo para admin: para el agente es un 404 de raíz (no redirige)', async () => {
    const agent = await load('/monitor', makeSession('agent'))
    expect(agent.state.location.pathname).toBe('/monitor')
    expect(notFoundAtRoot(agent)).toBe(true)
    const admin = await load('/monitor', makeSession('admin'))
    expect(notFoundAtRoot(admin)).toBe(false)
    expect(admin.state.location.pathname).toBe('/monitor')
  })

  it('si la API de sesión falla se trata como sin sesión', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    const queryClient = createTestQueryClient()
    const router = buildRouter(queryClient, '/dashboard')
    await router.load()
    expect(router.state.location.pathname).toBe('/login')
  })
})

// Monta el árbol real de rutas y carga sus chunks diferidos: con la máquina cargada (GATE con
// otros procesos) supera los 15 s globales.
describe('árbol de rutas real de la app', { timeout: 45_000 }, () => {
  it('sin sesión, / se queda en la landing pública (sin redirigir a /login)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(null)),
    )
    const queryClient = createTestQueryClient()
    const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: ['/'] }))
    await router.load()
    expect(router.state.location.pathname).toBe('/')
  })

  it('/settings?tab=team conserva la pestaña (deep link) y normaliza valores inválidos', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    const router = createAppRouter(
      queryClient,
      createMemoryHistory({ initialEntries: ['/settings?tab=team'] }),
    )
    await router.load()
    expect(router.state.location.pathname).toBe('/settings')
    expect(router.state.matches.at(-1)?.search).toEqual({ tab: 'team' })

    await router.navigate({ to: '/settings', search: { tab: 'nope' as 'general' } })
    expect(router.state.matches.at(-1)?.search).toEqual({ tab: 'general' })
  })

  it('rutas no permitidas muestran LA MISMA página 404 que una ruta inexistente', async () => {
    for (const [role, path] of [
      ['agent', '/zzz-no-existe'],
      ['agent', '/monitor'],
      ['read_only', '/properties/new'],
      ['read_only', '/leads/new'],
      ['read_only', '/appointments/new'],
      // Módulos sin ninguna sección visible para solo lectura.
      ['read_only', '/settings'],
      ['read_only', '/conectores'],
      ['read_only', '/empleado-ia'],
      ['read_only', '/appointments/agenda'],
    ] as const) {
      const queryClient = createTestQueryClient()
      queryClient.setQueryData(queryKeys.session, makeSession(role))
      const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [path] }))
      await router.load()
      // Sin redirección: la URL se conserva, como en cualquier 404.
      expect(router.state.location.pathname, `${role} ${path}`).toBe(path)
      const view = render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      )
      expect(
        await screen.findByRole('heading', { name: 'Esta dirección no existe' }, { timeout: 5000 }),
        `${role} ${path}`,
      ).toBeTruthy()
      // Sin el layout del panel (igual que la 404 de una ruta inexistente).
      expect(screen.queryByRole('complementary', { name: 'Barra lateral' })).toBeNull()
      view.unmount()
    }
  }, 30_000)

  it('2FA obligatoria sin configurar: el panel lleva a /security-setup', async () => {
    const queryClient = createTestQueryClient()
    const session = makeSession('admin')
    queryClient.setQueryData(queryKeys.session, {
      ...session,
      session: { ...session.session, mfaSetupRequired: true },
    })
    const router = createAppRouter(
      queryClient,
      createMemoryHistory({ initialEntries: ['/dashboard'] }),
    )
    await router.load()
    expect(router.state.location.pathname).toBe('/security-setup')
  })

  it('/security-setup sin la política pendiente vuelve al panel', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    const router = createAppRouter(
      queryClient,
      createMemoryHistory({ initialEntries: ['/security-setup'] }),
    )
    await router.load()
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  /** Sesión con la aceptación de términos pendiente y, opcionalmente, 2FA pendiente. */
  function legalPending(
    role: 'admin' | 'read_only',
    extra: { mfa?: boolean; root?: boolean } = {},
  ) {
    const base = makeSession(role)
    return {
      ...base,
      user: {
        ...base.user,
        ...(extra.root ? { platformAdmin: true, twoFactorEnabled: true } : {}),
      },
      session: {
        ...base.session,
        legalAcceptanceRequired: true,
        ...(extra.mfa ? { mfaSetupRequired: true } : {}),
      },
    }
  }

  async function landAt(session: unknown, path: string) {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, session)
    const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [path] }))
    await router.load()
    return router.state.location
  }

  it('sin aceptar los términos, el panel lleva a /aceptar-terminos conservando el destino', async () => {
    const loc = await landAt(legalPending('read_only'), '/leads?stage=new')
    expect(loc.pathname).toBe('/aceptar-terminos')
    expect(loc.search).toEqual({ redirect: '/leads?stage=new' })
  })

  it('la consola de plataforma también exige la aceptación al superadministrador', async () => {
    const loc = await landAt(legalPending('admin', { root: true }), '/plataforma/solicitudes')
    expect(loc.pathname).toBe('/aceptar-terminos')
  })

  it('con la 2FA obligatoria pendiente, primero /security-setup', async () => {
    expect((await landAt(legalPending('admin', { mfa: true }), '/dashboard')).pathname).toBe(
      '/security-setup',
    )
    expect((await landAt(legalPending('admin', { mfa: true }), '/aceptar-terminos')).pathname).toBe(
      '/security-setup',
    )
  })

  it('/aceptar-terminos sin sesión → /login; ya aceptados → al destino o al panel', async () => {
    expect((await landAt(null, '/aceptar-terminos')).pathname).toBe('/login')
    expect((await landAt(makeSession('agent'), '/aceptar-terminos')).pathname).toBe('/dashboard')
    expect(
      (await landAt(makeSession('agent'), '/aceptar-terminos?redirect=%2Fleads')).pathname,
    ).toBe('/leads')
    expect(
      (await landAt(makeSession('agent'), '/aceptar-terminos?redirect=%2F%2Fevil.example'))
        .pathname,
    ).toBe('/dashboard')
  })

  it('con la aceptación pendiente /aceptar-terminos muestra la pantalla', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, legalPending('read_only'))
    const router = createAppRouter(
      queryClient,
      createMemoryHistory({ initialEntries: ['/aceptar-terminos'] }),
    )
    await router.load()
    expect(router.state.location.pathname).toBe('/aceptar-terminos')
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
    expect(
      await screen.findByRole('heading', { name: /acepta los términos de tu cuenta/ }),
    ).toBeTruthy()
    // Sin el layout del panel: no hay barra lateral ni navegación a otras pantallas.
    expect(screen.queryByRole('complementary', { name: 'Barra lateral' })).toBeNull()
  })
})
