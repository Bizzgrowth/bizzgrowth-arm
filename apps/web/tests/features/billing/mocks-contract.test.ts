import { billingOverviewSchema, planSchema } from '@inmobiliaria/contracts'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { billingHandlers } from '@/mocks/handlers/billing'

/**
 * los mocks de facturación cumplen el contrato. Antes `storageBytes` era 3,2 GB con
 * decimales y la web registraba "respuesta fuera de contrato" en la consola en cada carga.
 */
const server = setupServer(...billingHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())
afterEach(() => vi.restoreAllMocks())

describe('mocks de facturación ↔ contratos', () => {
  it('GET /v1/billing cumple billingOverviewSchema sin avisos en la consola', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const overview = await api.get('/v1/billing', { schema: billingOverviewSchema })
    expect(Number.isInteger(overview.usage.storageBytes)).toBe(true)
    expect(overview.plan.id).toBe('esencial')
    expect(error).not.toHaveBeenCalled()
  })

  it('GET /v1/billing/plans cumple el catálogo', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const plans = await api.get('/v1/billing/plans', {
      schema: z.object({ items: z.array(planSchema) }),
    })
    expect(plans.items.length).toBeGreaterThan(0)
    expect(error).not.toHaveBeenCalled()
  })
})
