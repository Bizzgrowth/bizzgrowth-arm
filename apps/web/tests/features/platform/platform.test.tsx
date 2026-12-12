import type {
  PartnerRequestDetail,
  PartnerRequestSummary,
  PlatformOverview,
  PlatformTenantDetail,
} from '@inmobiliaria/contracts'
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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { RequestsPage } from '../../../src/features/platform/components/requests-page'
import { TenantsPage } from '../../../src/features/platform/components/tenants-page'
import { requirePlatformAdmin } from '../../../src/features/platform/guard'
import { validateRequestSearch, validateTenantSearch } from '../../../src/features/platform/search'
import { SuspendedBanner } from '../../../src/features/platform/suspended-banner'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * Consola de plataforma en la web: guarda (paridad con la API: quien no es
 * superadministrador ve la MISMA 404 de raíz), solicitudes (lista, detalle, aprobar y crear con
 * invitación), inmobiliarias (conteos, estado) y el aviso de suspensión del panel.
 */

const NOW = '2026-11-08T12:00:00.000Z'
const REQ_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'

const summary: PartnerRequestSummary = {
  id: REQ_ID,
  companyName: 'Altos del Poblado',
  contactName: 'Mariana Ochoa',
  email: 'mariana@altos.test',
  phone: '+573004561234',
  cities: 'Medellín, Envigado',
  propertyRange: '101-500',
  status: 'new',
  hasNotes: false,
  createdAt: NOW,
  reviewedAt: null,
}
const detail: PartnerRequestDetail = {
  ...summary,
  nit: '901234567-8',
  contactRole: 'Gerente',
  siteOrSocial: 'https://instagram.com/altos',
  message: 'Queremos publicar con ustedes',
  consentAt: NOW,
  notes: null,
  reviewedBy: null,
  updatedAt: NOW,
  tenant: null,
}
const overview: PlatformOverview = {
  requests: { new: 1, contacted: 0, approved: 0, rejected: 0 },
  tenants: { total: 2, active: 1, suspended: 1, inPortal: 1 },
}
const tenant: PlatformTenantDetail = {
  id: TENANT_ID,
  name: 'Altos del Poblado',
  slug: 'altos-del-poblado',
  city: 'Medellín',
  logoUrl: null,
  status: 'active',
  portalEnabled: false,
  tenantCatalogEnabled: true,
  visibleInPortal: false,
  suspendedAt: null,
  createdAt: NOW,
  counts: { properties: 0, activeProperties: 0, leads: 0, users: 1 },
  suspendedReason: null,
  admins: [
    {
      id: REQ_ID,
      fullName: 'Mariana Ochoa',
      email: 'mariana@altos.test',
      avatarUrl: null,
      status: 'invited',
    },
  ],
  publicCatalogUrl: 'http://localhost/p/altos-del-poblado',
}
const page = <T,>(items: T[]) => ({
  success: true,
  data: { items, total: items.length, page: 1, pageSize: 20, totalPages: 1 },
})

let approveBody: unknown = null
const server = setupServer(
  http.get(`${API_BASE}/platform/overview`, () =>
    HttpResponse.json({ success: true, data: overview }),
  ),
  http.get(`${API_BASE}/platform/partner-requests`, () => HttpResponse.json(page([summary]))),
  http.get(`${API_BASE}/platform/partner-requests/${REQ_ID}`, () =>
    HttpResponse.json({ success: true, data: detail }),
  ),
  http.post(`${API_BASE}/platform/partner-requests/${REQ_ID}/approve`, async ({ request }) => {
    approveBody = await request.json()
    return HttpResponse.json(
      {
        success: true,
        data: {
          request: {
            ...detail,
            status: 'approved',
            tenant: { id: TENANT_ID, name: tenant.name, slug: tenant.slug },
          },
          tenant,
          invitation: {
            email: 'mariana@altos.test',
            emailSent: false,
            inviteUrl: 'http://localhost/reset-password?token=abc&invite=1',
          },
        },
      },
      { status: 201 },
    )
  }),
  http.get(`${API_BASE}/platform/tenants`, () =>
    HttpResponse.json(
      page([
        tenant,
        {
          ...tenant,
          id: '33333333-3333-4333-8333-333333333333',
          name: 'Caribe Hogar',
          slug: 'caribe-hogar',
          status: 'suspended',
          suspendedAt: NOW,
          counts: { properties: 15, activeProperties: 12, leads: 7, users: 3 },
        },
      ]),
    ),
  ),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  approveBody = null
})
afterAll(() => server.close())

// --- Guarda -----------------------------------------------------------------------------------

function guardRouter(queryClient: QueryClient) {
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: () => <Outlet />,
  })
  const login = createRoute({ getParentRoute: () => root, path: '/login' })
  const setup = createRoute({ getParentRoute: () => root, path: '/security-setup' })
  const console = createRoute({
    getParentRoute: () => root,
    path: '/plataforma',
    beforeLoad: requirePlatformAdmin,
  })
  return createRouter({
    routeTree: root.addChildren([login, setup, console]),
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: ['/plataforma'] }),
  })
}

async function loadConsole(session: ReturnType<typeof makeSession> | null) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, session)
  const router = guardRouter(queryClient)
  await router.load()
  const rootMatch = router.state.matches[0]
  return {
    path: router.state.location.pathname,
    notFound: rootMatch?.routeId === rootRouteId && isNotFound(rootMatch.error),
  }
}

const platformSession = (extra: { mfaSetupRequired?: boolean } = {}) => {
  const s = makeSession('admin')
  return {
    ...s,
    user: { ...s.user, platformAdmin: true, twoFactorEnabled: true },
    session: { ...s.session, ...extra },
  }
}

describe('guarda de /plataforma (paridad con la API)', () => {
  it('sin sesión → /login', async () => {
    expect((await loadConsole(null)).path).toBe('/login')
  })

  it('usuarios de inmobiliaria (los 3 roles) → la misma 404 de raíz, sin llamar a la API', async () => {
    let called = false
    server.use(
      http.get(`${API_BASE}/platform/me`, () => {
        called = true
        return HttpResponse.json(
          { success: false, error: { code: 'NOT_FOUND', message: 'x' } },
          { status: 404 },
        )
      }),
    )
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      const r = await loadConsole(makeSession(role))
      expect(r.notFound, role).toBe(true)
      expect(r.path).toBe('/plataforma')
    }
    expect(called).toBe(false)
  })

  it('superadministrador sin 2FA → /security-setup', async () => {
    expect((await loadConsole(platformSession({ mfaSetupRequired: true }))).path).toBe(
      '/security-setup',
    )
  })

  it('si la API dice 404 (rol revocado) → 404 de raíz; 403 MFA → /security-setup', async () => {
    server.use(
      http.get(`${API_BASE}/platform/me`, () =>
        HttpResponse.json(
          { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
          { status: 404 },
        ),
      ),
    )
    expect((await loadConsole(platformSession())).notFound).toBe(true)
    server.use(
      http.get(`${API_BASE}/platform/me`, () =>
        HttpResponse.json(
          { success: false, error: { code: 'MFA_SETUP_REQUIRED', message: 'x' } },
          { status: 403 },
        ),
      ),
    )
    expect((await loadConsole(platformSession())).path).toBe('/security-setup')
  })

  it('superadministrador con 2FA entra', async () => {
    server.use(
      http.get(`${API_BASE}/platform/me`, () =>
        HttpResponse.json({
          success: true,
          data: {
            userId: REQ_ID,
            email: 'root@plataforma.test',
            fullName: 'Root',
            role: 'superadmin',
            permissions: ['platform:session'],
          },
        }),
      ),
    )
    const r = await loadConsole(platformSession())
    expect(r).toEqual({ path: '/plataforma', notFound: false })
  })
})

// --- Páginas ----------------------------------------------------------------------------------

async function renderPage(path: string) {
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: () => <Outlet />,
  })
  // La consola vive dentro del layout del panel (`/_app/plataforma/...`).
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: () => <Outlet /> })
  const layout = createRoute({
    getParentRoute: () => app,
    path: '/plataforma',
    component: () => <Outlet />,
  })
  const requests = createRoute({
    getParentRoute: () => layout,
    path: '/solicitudes',
    validateSearch: validateRequestSearch,
    component: RequestsPage,
  })
  const tenants = createRoute({
    getParentRoute: () => layout,
    path: '/inmobiliarias',
    validateSearch: validateTenantSearch,
    component: TenantsPage,
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, platformSession())
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([layout.addChildren([requests, tenants])])]),
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
  return router
}

describe('solicitudes', () => {
  it('lista con filtro por estado y conteos; el detalle se abre en panel lateral', async () => {
    const user = userEvent.setup()
    const router = await renderPage('/plataforma/solicitudes')
    const row = await screen.findByRole('button', { name: /^(?!Acciones).*Altos del Poblado/ })
    expect(within(row).getByText('Medellín, Envigado')).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Filtrar por estado' })).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: /Contactadas/ }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({ status: 'contacted' }))
    await user.click(row)
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText('901234567-8')).toBeTruthy()
    expect(within(sheet).getByRole('button', { name: 'Aprobar y crear inmobiliaria' })).toBeTruthy()
  })

  it('aprobar y crear: valida, envía lo acordado y muestra el enlace si no hay correo', async () => {
    const user = userEvent.setup()
    await renderPage(`/plataforma/solicitudes?id=${REQ_ID}`)
    await user.click(await screen.findByRole('button', { name: 'Aprobar y crear inmobiliaria' }))
    const slug = await screen.findByLabelText('Identificador (slug)')
    expect((slug as HTMLInputElement).value).toBe('altos-del-poblado')
    expect((screen.getByLabelText('Ciudad principal') as HTMLInputElement).value).toBe('Medellín')
    await user.clear(slug)
    await user.type(slug, 'X')
    await user.click(screen.getByRole('button', { name: 'Crear e invitar' }))
    expect(await screen.findByText(/Mínimo 3 caracteres|Solo minúsculas/)).toBeTruthy()
    expect(approveBody).toBeNull()
    await user.clear(slug)
    await user.type(slug, 'altos-poblado')
    await user.click(screen.getByRole('button', { name: 'Crear e invitar' }))
    expect(await screen.findByRole('heading', { name: 'Inmobiliaria creada' })).toBeTruthy()
    expect(approveBody).toMatchObject({
      tenantName: 'Altos del Poblado',
      slug: 'altos-poblado',
      city: 'Medellín',
      portalEnabled: false,
      adminEmail: 'mariana@altos.test',
    })
    expect(JSON.stringify(approveBody)).not.toMatch(/password/i)
    expect((screen.getByLabelText('Enlace de invitación') as HTMLInputElement).value).toContain(
      'invite=1',
    )
  })
})

describe('inmobiliarias', () => {
  it('tarjetas con estado, publicación y conteos', async () => {
    await renderPage('/plataforma/inmobiliarias')
    const caribe = await screen.findByRole('button', { name: /^(?!Acciones).*Caribe Hogar/ })
    expect(within(caribe).getByText('Suspendida')).toBeTruthy()
    expect(within(caribe).getByText('12')).toBeTruthy()
    const altos = screen.getByRole('button', { name: /^(?!Acciones).*Altos del Poblado/ })
    expect(within(altos).getByText('Fuera del portal')).toBeTruthy()
    expect(await screen.findByText(/2 en total · 1 visible en el portal/)).toBeTruthy()
  })
})

describe('aviso de suspensión en el panel', () => {
  function renderBanner(suspended: boolean) {
    const queryClient = createTestQueryClient()
    const s = makeSession('agent')
    queryClient.setQueryData(queryKeys.session, {
      ...s,
      tenant: { ...s.tenant, ...(suspended ? { suspended: true } : {}) },
    })
    return render(
      <QueryClientProvider client={queryClient}>
        <SuspendedBanner />
      </QueryClientProvider>,
    )
  }
  it('solo aparece si la inmobiliaria está suspendida (sin el motivo interno)', () => {
    const off = renderBanner(false)
    expect(off.container.textContent).toBe('')
    off.unmount()
    renderBanner(true)
    expect(screen.getByRole('status').textContent).toMatch(/Cuenta suspendida/)
  })
})

describe('parámetros de URL', () => {
  it('descarta valores inválidos', () => {
    expect(validateRequestSearch({ status: 'hack', id: 'no-uuid', page: '0' })).toEqual({
      status: undefined,
      q: undefined,
      page: undefined,
      id: undefined,
    })
    expect(validateTenantSearch({ status: 'suspended', page: '3', id: TENANT_ID })).toMatchObject({
      status: 'suspended',
      page: 3,
      id: TENANT_ID,
    })
  })
})
