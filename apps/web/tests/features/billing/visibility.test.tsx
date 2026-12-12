import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useBillingHidden } from '../../../src/features/billing/visibility'
import { createTestQueryClient } from '../../support/utils'

function stub(data: { stripeConfigured: boolean; planLimitsEnabled: boolean }) {
  const fetchMock = vi.fn(async () =>
    Response.json({
      success: true,
      data: {
        plan: {
          id: 'esencial',
          name: 'Esencial',
          description: '',
          monthlyPrice: 0,
          setupPrice: 0,
          currency: 'COP',
          features: [],
          limits: {
            properties: null,
            users: 3,
            leadsPerMonth: 300,
            storageBytes: null,
            aiRequestsPerDay: null,
          },
          highlighted: true,
        },
        subscription: null,
        usage: {
          properties: 0,
          users: 1,
          leadsThisMonth: 0,
          leadsOverPlanThisMonth: 0,
          storageBytes: 0,
          aiRequestsToday: 0,
        },
        canCreate: true,
        blockedReason: null,
        ...data,
      },
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={createTestQueryClient()}>{children}</QueryClientProvider>
)

describe('useBillingHidden (alianza sin planes)', () => {
  it('sin Stripe y con límites apagados → se oculta Facturación', async () => {
    stub({ stripeConfigured: false, planLimitsEnabled: false })
    const { result } = renderHook(() => useBillingHidden(true), { wrapper })
    await waitFor(() => expect(result.current).toBe(true))
  })

  it.each([
    { stripeConfigured: true, planLimitsEnabled: false },
    { stripeConfigured: false, planLimitsEnabled: true },
  ])('con Stripe o con límites encendidos se muestra (%o)', async (data) => {
    const f = stub(data)
    const { result } = renderHook(() => useBillingHidden(true), { wrapper })
    await waitFor(() => expect(f).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current).toBe(false)
  })

  it('si el rol no ve facturación no consulta nada', () => {
    const f = stub({ stripeConfigured: false, planLimitsEnabled: false })
    const { result } = renderHook(() => useBillingHidden(false), { wrapper })
    expect(result.current).toBe(false)
    expect(f).not.toHaveBeenCalled()
  })
})
