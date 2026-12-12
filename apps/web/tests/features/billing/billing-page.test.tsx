import { type BillingOverview, getPlan } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { BillingPage } from '../../../src/features/billing/billing-page'
import { createTestQueryClient, makeSession } from '../../support/utils'

const overview = (patch: Partial<BillingOverview> = {}): BillingOverview => ({
  plan: getPlan('esencial'),
  subscription: {
    plan: 'esencial',
    status: 'trialing',
    currentPeriodStart: '2026-11-01T00:00:00.000Z',
    currentPeriodEnd: '2026-12-01T00:00:00.000Z',
    cancelAtPeriodEnd: false,
    canceledAt: null,
    trialEnd: '2026-11-20T00:00:00.000Z',
  },
  usage: {
    properties: 14,
    users: 3,
    leadsThisMonth: 182,
    leadsOverPlanThisMonth: 0,
    storageBytes: 3 * 1024 ** 3,
    aiRequestsToday: 12,
  },
  canCreate: true,
  blockedReason: null,
  stripeConfigured: true,
  planLimitsEnabled: true,
  ...patch,
})

const notConfigured = () =>
  Response.json(
    {
      success: false,
      error: { code: 'INTEGRATION_NOT_CONFIGURED', message: 'Stripe no está configurado' },
    },
    { status: 503 },
  )

/** `fetch` simulado por ruta: `/api/v1/billing` y `/api/v1/billing/checkout`. */
function stubApi(routes: { overview: () => Response; checkout?: () => Response }) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/v1/billing/checkout')) {
      return routes.checkout?.() ?? Response.json({ success: true, data: { url: 'https://x.co' } })
    }
    if (url.endsWith('/v1/billing')) return routes.overview()
    return Response.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'no' } },
      {
        status: 404,
      },
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderPage(role: 'admin' | 'agent' = 'admin') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  return render(
    <QueryClientProvider client={queryClient}>
      <BillingPage />
    </QueryClientProvider>,
  )
}

describe('BillingPage', () => {
  it('muestra "Facturación no configurada" y oculta el checkout si Stripe no está configurado', async () => {
    stubApi({
      overview: () => Response.json({ success: true, data: overview({ stripeConfigured: false }) }),
    })
    renderPage()
    expect(await screen.findByText('Facturación no configurada')).toBeTruthy()
    expect(screen.getByText('Plan Esencial')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Activar suscripción/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Portal de facturación/ })).toBeNull()
    // El consumo se sigue mostrando.
    expect(screen.getByRole('meter', { name: 'Usuarios' }).getAttribute('aria-valuetext')).toBe(
      '3 de 3',
    )
  })

  it('pasa al estado "no configurada" cuando el checkout responde 503', async () => {
    const user = userEvent.setup()
    stubApi({
      overview: () => Response.json({ success: true, data: overview() }),
      checkout: notConfigured,
    })
    renderPage()
    const activate = await screen.findByRole('button', { name: /Activar suscripción/ })
    expect(screen.queryByText('Facturación no configurada')).toBeNull()
    await user.click(activate)
    expect(await screen.findByText('Facturación no configurada')).toBeTruthy()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Activar suscripción/ })).toBeNull(),
    )
  })

  it('si GET /billing responde 503 muestra el aviso y el plan del catálogo', async () => {
    stubApi({ overview: notConfigured })
    renderPage()
    expect(await screen.findByText('Facturación no configurada')).toBeTruthy()
    expect(screen.getByText('Plan Esencial')).toBeTruthy()
  })

  it('un agente ve el plan pero no puede gestionar la suscripción', async () => {
    stubApi({ overview: () => Response.json({ success: true, data: overview() }) })
    renderPage('agent')
    expect(
      await screen.findByText('Solo los administradores pueden gestionar la suscripción.'),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Activar suscripción/ })).toBeNull()
  })

  it('con leads fuera de plan muestra el aviso con el conteo (y nada bajo el 80 %)', async () => {
    stubApi({
      overview: () =>
        Response.json({
          success: true,
          data: overview({
            usage: {
              properties: 14,
              users: 3,
              leadsThisMonth: 312,
              leadsOverPlanThisMonth: 12,
              storageBytes: 0,
              aiRequestsToday: 0,
            },
          }),
        }),
    })
    renderPage()
    const notice = await screen.findByTestId('lead-quota-notice')
    expect(notice.textContent).toContain('12 leads llegaron por encima de tu plan este mes')
    expect(notice.textContent).toContain('312 leads de 300')
    expect(notice.getAttribute('role')).toBe('alert')
  })

  it('al 80 % avisa sin alarma; con 182/300 no hay aviso', async () => {
    stubApi({
      overview: () =>
        Response.json({
          success: true,
          data: overview({
            usage: {
              properties: 1,
              users: 1,
              leadsThisMonth: 250,
              leadsOverPlanThisMonth: 0,
              storageBytes: 0,
              aiRequestsToday: 0,
            },
          }),
        }),
    })
    const first = renderPage()
    const notice = await screen.findByTestId('lead-quota-notice')
    expect(notice.textContent).toContain('Vas en el 83 % de tus leads del mes')
    expect(notice.getAttribute('role')).toBe('status')
    first.unmount()
    stubApi({ overview: () => Response.json({ success: true, data: overview() }) })
    renderPage()
    expect(await screen.findByText('Plan Esencial')).toBeTruthy()
    expect(screen.queryByTestId('lead-quota-notice')).toBeNull()
  })

  it('límites de plan apagados (por defecto): sin medidores, avisos de cuota ni banner de suscripción', async () => {
    stubApi({
      overview: () =>
        Response.json({
          success: true,
          data: overview({
            planLimitsEnabled: false,
            usage: {
              properties: 1,
              users: 9,
              leadsThisMonth: 900,
              leadsOverPlanThisMonth: 0,
              storageBytes: 0,
              aiRequestsToday: 0,
            },
          }),
        }),
    })
    renderPage()
    expect(await screen.findByText('Plan Esencial')).toBeTruthy()
    expect(screen.queryByText('Consumo del plan')).toBeNull()
    expect(screen.queryByRole('meter')).toBeNull()
    expect(screen.queryByTestId('lead-quota-notice')).toBeNull()
  })
})
