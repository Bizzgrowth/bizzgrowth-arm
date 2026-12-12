import { paginated, type UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AssistantConfigPage } from '@/features/assistant-config/assistant-config-page'
import type { AssistantTab } from '@/features/assistant-config/tabs'
import { ASSISTANT_ACCESS } from '@/features/assistant-config/tabs'
import { requireAnyPermission } from '@/features/auth/guards'
import { AppLayout } from '@/features/shell/app-layout'
import { NAV_ITEMS } from '@/features/shell/nav-items'
import { queryKeys } from '@/lib/query-keys'
import { createAppRouter } from '@/router'
import { makeState, mockViewport, tenantFixture } from '../../support/assistant-config'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'
import { stubApi } from '../settings/test-helpers'

/*
 * paridad de permisos del módulo Empleado IA. El flujo, las pruebas, las versiones y
 * el consumo son de `assistant:configure` (admin). El módulo absorbe Conocimiento (antes
 * Configuración › Documentos, `documents:read`: también el asesor) y Automatizaciones
 * (`automations:read`, admin). Solo lectura no ve ninguna: sin entrada en el menú y la ruta da la
 * MISMA página 404 que una inexistente.
 */

async function sidebar(role: UserRole) {
  mockViewport({ wide: true })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_app',
    component: AppLayout,
  })
  const page = createRoute({
    getParentRoute: () => appRoute,
    path: '/dashboard',
    component: () => <h1>Inicio</h1>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([appRoute.addChildren([page])]),
    history: createMemoryHistory({ initialEntries: ['/dashboard'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1 })
  return screen.getByRole('complementary', { name: 'Barra lateral' })
}

function renderPage(role: UserRole, tab: AssistantTab = 'flow') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  return renderWithRouter(<AssistantConfigPage tab={tab} onTabChange={() => {}} />, {
    queryClient,
  })
}

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Secciones del Empleado IA' }))
    .getAllByRole('tab')
    .map((t) => t.textContent?.trim())

describe('Empleado IA: entrada del menú y ruta', () => {
  it('la entrada del menú pide alguno de los permisos de sus pestañas', () => {
    const item = NAV_ITEMS.find((i) => i.to === '/empleado-ia')
    expect(item?.permission).toBeUndefined()
    expect(item?.anyOf).toEqual(ASSISTANT_ACCESS)
    expect([...ASSISTANT_ACCESS].sort()).toEqual(
      ['assistant:configure', 'automations:read', 'documents:read'].sort(),
    )
  })

  it.each(['admin', 'agent'] as const)('%s ve «Empleado IA» en el menú lateral', async (role) => {
    const nav = within(await sidebar(role))
    expect(nav.getByRole('link', { name: /Empleado IA/ }).getAttribute('href')).toBe('/empleado-ia')
    expect(nav.queryByRole('link', { name: /^Asistente/ })).toBeNull()
  })

  it('solo lectura: sin entrada en el menú y la ruta da el 404 genérico', async () => {
    expect(
      within(await sidebar('read_only')).queryByRole('link', { name: /Empleado IA/ }),
    ).toBeNull()
    expect(() => requireAnyPermission(makeSession('read_only'), ASSISTANT_ACCESS)).toThrow()
  })

  it('la guarda deja pasar al admin y al asesor', () => {
    for (const role of ['admin', 'agent'] as const) {
      expect(() => requireAnyPermission(makeSession(role), ASSISTANT_ACCESS)).not.toThrow()
    }
  })
})

describe('Empleado IA: pestañas por rol', () => {
  it('admin: Flujo, Probar, Versiones, Consumo, Conocimiento y Automatizaciones', async () => {
    stubApi({
      'GET /v1/assistant': () => ({ body: makeState() }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': () => ({
        body: paginated([], 0, { page: 1, pageSize: 10 }),
      }),
      'GET /v1/documents': () => ({ body: paginated([], 0, { page: 1, pageSize: 100 }) }),
    })
    renderPage('admin', 'knowledge')
    expect(await screen.findByText('Documentos del Empleado IA')).toBeTruthy()
    expect(tabNames()).toEqual([
      'Flujo',
      'Probar',
      'Versiones',
      'Consumo',
      'Voz',
      // Menús de opciones (solo `assistant:configure`).
      'Mensajes',
      'Conocimiento',
      'Automatizaciones',
    ])
    expect(screen.getByRole('button', { name: /Publicar/ })).toBeTruthy()
  })

  it('asesor: solo Conocimiento (puede subir) y el estado en solo lectura; nada del flujo', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/documents': () => ({ body: paginated([], 0, { page: 1, pageSize: 100 }) }),
    })
    // `?tab=` vacío o de una pestaña ajena (flujo) cae en la primera visible: Conocimiento.
    renderPage('agent', 'flow')
    expect(await screen.findByText('Documentos del Empleado IA')).toBeTruthy()
    expect(tabNames()).toEqual(['Conocimiento'])
    expect(screen.getByText('Arrastra tus documentos o haz clic para elegirlos')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Publicar/ })).toBeNull()
    const toggle = await screen.findByRole('switch', { name: 'Empleado IA activo' })
    expect((toggle as HTMLButtonElement).disabled).toBe(true)
    // Nunca pide el estado del flujo (la API le respondería 404).
    expect(api.calls.some((c) => c.path.startsWith('/v1/assistant'))).toBe(false)
  })
})

describe('una sola ruta, /empleado-ia', () => {
  it('/asistente ya no existe (404 normal del router); /empleado-ia sí', () => {
    const router = createAppRouter(createTestQueryClient(), createMemoryHistory())
    const paths = Object.keys(router.routesByPath)
    expect(paths).toContain('/empleado-ia')
    expect(paths.filter((p) => p.includes('asistente'))).toEqual([])
  })
})
