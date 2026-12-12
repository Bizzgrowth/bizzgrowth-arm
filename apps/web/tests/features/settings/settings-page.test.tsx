import type { UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  isRedirect,
  Outlet,
  RouterProvider,
  useNavigate,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { Route as BillingRoute } from '@/routes/_app/billing'
import { SettingsPage } from '../../../src/features/settings/settings-page'
import {
  parseSettingsSearch,
  resolveSettingsTab,
  SETTINGS_TABS,
} from '../../../src/features/settings/settings-tab-ids'
import { createTestQueryClient, makeSession } from '../../support/utils'
import { stubApi } from './test-helpers'

async function renderSettingsAt(url: string, role: UserRole = 'admin') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings',
    validateSearch: parseSettingsSearch,
    component: function SettingsRoute() {
      const { tab } = settingsRoute.useSearch()
      const navigate = useNavigate()
      return (
        <SettingsPage
          tab={tab}
          onTabChange={(t) => void navigate({ to: '/settings', search: { tab: t } })}
        />
      )
    },
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([settingsRoute]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { router }
}

describe('parseSettingsSearch', () => {
  it('acepta pestañas conocidas y cae en "general" con valores desconocidos', () => {
    expect(parseSettingsSearch({ tab: 'team' })).toEqual({ tab: 'team' })
    expect(parseSettingsSearch({ tab: 'privacy' })).toEqual({ tab: 'privacy' })
    expect(parseSettingsSearch({ tab: 'billing' })).toEqual({ tab: 'billing' })
    expect(parseSettingsSearch({ tab: 'nope' })).toEqual({ tab: 'general' })
    expect(parseSettingsSearch({})).toEqual({ tab: 'general' })
  })

  it('las pestañas que se fueron a otros módulos ya no existen aquí (sin alias)', () => {
    for (const gone of [
      'agenda',
      'whatsapp',
      'canales',
      'bot',
      'empleado-ia',
      'documents',
      'automations',
      'excluded',
      'integrations',
      'api',
      'api-keys',
      'profile',
      'perfil',
      'security',
      'preferences',
      'apariencia',
    ]) {
      expect(resolveSettingsTab(gone), gone).toBeNull()
      expect(parseSettingsSearch({ tab: gone })).toEqual({ tab: 'general' })
    }
  })

  it('normaliza los alias en español de las que siguen (sin distinguir mayúsculas)', () => {
    expect(resolveSettingsTab('facturacion')).toBe('billing')
    expect(resolveSettingsTab('Facturación')).toBe('billing')
    expect(resolveSettingsTab('privacidad')).toBe('privacy')
    expect(resolveSettingsTab('bandeja')).toBe('inbox')
    expect(resolveSettingsTab(42)).toBeNull()
    expect(parseSettingsSearch({ tab: 'EQUIPO' })).toEqual({ tab: 'team' })
  })
})

describe('/billing (URL antigua)', () => {
  it('redirige a Configuración › Facturación sin dejar entrada en el historial', () => {
    const beforeLoad = BillingRoute.options.beforeLoad as unknown as () => void
    let thrown: unknown
    try {
      beforeLoad()
    } catch (e) {
      thrown = e
    }
    expect(isRedirect(thrown)).toBe(true)
    const opts = (thrown as { options: { to: string; search: unknown; replace?: boolean } }).options
    expect(opts.to).toBe('/settings')
    expect(opts.search).toEqual({ tab: 'billing' })
    expect(opts.replace).toBe(true)
  })
})

const tabNames = (name: string) =>
  within(screen.getByRole('tablist', { name }))
    .getAllByRole('tab')
    .map((t) => t.textContent?.trim())

describe('SettingsPage — solo lo de la inmobiliaria', () => {
  it('admin: General, Equipo y roles, Notificaciones, Bandeja, Privacidad y Facturación', async () => {
    stubApi({})
    await renderSettingsAt('/settings?tab=billing')
    await screen.findByRole('tablist', { name: 'Inmobiliaria' })
    expect(tabNames('Inmobiliaria')).toEqual([
      'General',
      'Equipo y roles',
      'Notificaciones',
      // Respuestas rápidas, etiquetas, límites contra spam y chats eliminados.
      'Bandeja',
      'Privacidad',
      'Facturación',
    ])
    expect(SETTINGS_TABS).toHaveLength(6)
    // Ni «Mi cuenta» ni las secciones que se fueron a Conectores, Empleado IA o Citas.
    expect(screen.queryByRole('tablist', { name: 'Mi cuenta' })).toBeNull()
    for (const gone of [
      /Perfil/,
      /Seguridad/,
      /Preferencias/,
      /Canales/,
      /Integraciones/,
      /API keys/,
      /Empleado IA/,
      /Documentos/,
      /Automatizaciones/,
      /Agenda/,
      /Contactos excluidos/,
    ]) {
      expect(screen.queryByRole('tab', { name: gone })).toBeNull()
    }
    // La regla a la vista: lo personal está en Mi cuenta.
    expect(screen.getByRole('link', { name: 'Mi cuenta' }).getAttribute('href')).toBe(
      '/mi-cuenta?tab=profile',
    )
  })

  it('al cambiar de pestaña actualiza la URL', async () => {
    stubApi({
      'GET /v1/users': () => ({
        body: { items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 },
      }),
    })
    const { router } = await renderSettingsAt('/settings?tab=general')
    await userEvent.click(await screen.findByRole('tab', { name: /Equipo y roles/ }))
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'team' }))
  })

  it('Privacidad: contactos excluidos y dónde se atienden los derechos de los titulares', async () => {
    stubApi({
      'GET /v1/excluded-contacts': () => ({
        body: { items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 },
      }),
    })
    await renderSettingsAt('/settings?tab=privacy')
    expect(await screen.findByText('Excluir un número')).toBeTruthy()
    expect(await screen.findByText('Derechos de los titulares')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ir a Leads/ }).getAttribute('href')).toBe('/leads')
  })

  it('un agente: General, Equipo y roles, Bandeja y Privacidad; ?tab=billing cae en General', async () => {
    stubApi({})
    await renderSettingsAt('/settings?tab=billing', 'agent')
    expect(
      (await screen.findByRole('tab', { name: /General/ })).getAttribute('aria-selected'),
    ).toBe('true')
    expect(tabNames('Inmobiliaria')).toEqual(['General', 'Equipo y roles', 'Bandeja', 'Privacidad'])
  })
})
