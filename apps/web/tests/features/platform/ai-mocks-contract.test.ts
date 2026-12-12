import {
  aiAlertsConfigSchema,
  aiBalanceSchema,
  aiModelListSchema,
  aiProviderStatusSchema,
  aiRoutingSchema,
  aiSpendSchema,
  infraAlertsViewSchema,
} from '@inmobiliaria/contracts'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'

/*
 * F2-B: los mocks de la consola › IA y de Configuración › Notificaciones (para revisarlas en
 * el navegador con `VITE_USE_MOCKS=true`) cumplen los contratos y la consola solo responde al
 * superadministrador del mock.
 */
const server = setupServer(...platformAiHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

const ROOT = '0b7c9e1a-3d5f-4a2c-8e6b-9f1d3a5c7e90'
const signIn = (platformAdmin: boolean) =>
  localStorage.setItem(
    'inmo-mock-db-v2',
    JSON.stringify({ sessionUserId: ROOT, users: [{ id: ROOT, platformAdmin }] }),
  )

const cases: [string, z.ZodType][] = [
  ['/platform/ai/providers', z.array(aiProviderStatusSchema)],
  ['/platform/ai/providers/deepseek/models', aiModelListSchema],
  ['/platform/ai/providers/deepseek/balance', aiBalanceSchema],
  ['/platform/ai/providers/openai/balance', aiBalanceSchema],
  ['/platform/ai/routing', aiRoutingSchema],
  ['/platform/ai/spend?from=2026-11-01&to=2026-11-30&bucket=day', aiSpendSchema],
  ['/platform/ai/spend?from=2026-01-01&to=2026-12-31&bucket=month', aiSpendSchema],
  ['/platform/ai/alerts', aiAlertsConfigSchema],
  ['/platform/infra/alerts', infraAlertsViewSchema],
  ['/v1/tenant/ai-alerts', aiAlertsConfigSchema],
]

describe('mocks de la consola › IA ↔ contratos', () => {
  it.each(cases)('GET %s cumple el contrato sin avisos', async (path, schema) => {
    signIn(true)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const [url, query] = path.split('?')
    const data = await api.get(url ?? path, {
      schema,
      query: Object.fromEntries(new URLSearchParams(query ?? '')),
    })
    expect(data).toBeTruthy()
    expect(error.mock.calls).toEqual([])
  })

  it('otra cuenta: 404 como la API', async () => {
    signIn(false)
    await expect(api.get('/platform/ai/providers')).rejects.toMatchObject({ status: 404 })
  })
})
