import {
  moderationMediaItemSchema,
  moderationPropertySummarySchema,
  paginatedSchema,
  partnerRequestSummarySchema,
  platformAuditEntrySchema,
  platformMeSchema,
  platformOverviewSchema,
  platformTenantSummarySchema,
} from '@inmobiliaria/contracts'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { api } from '@/lib/api-client'
import { platformHandlers } from '@/mocks/handlers/platform'

/*
 * Los mocks de la consola de plataforma (para revisarla en el navegador con
 * `VITE_USE_MOCKS=true`) cumplen los contratos y solo responden al superadministrador del mock
 * (`root@demo.co`); a cualquier otra cuenta, la misma 404 de la API.
 */
const server = setupServer(...platformHandlers)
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
  ['/platform/me', platformMeSchema],
  ['/platform/overview', platformOverviewSchema],
  ['/platform/partner-requests', paginatedSchema(partnerRequestSummarySchema)],
  ['/platform/tenants', paginatedSchema(platformTenantSummarySchema)],
  ['/platform/audit-log', paginatedSchema(platformAuditEntrySchema)],
  ['/platform/moderation/properties?view=hidden', paginatedSchema(moderationPropertySummarySchema)],
  ['/platform/moderation/media', paginatedSchema(moderationMediaItemSchema)],
]

describe('mocks de la consola de plataforma ↔ contratos', () => {
  it.each(cases)('GET %s cumple el contrato sin avisos', async (path, schema) => {
    signIn(true)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const [url, query] = path.split('?')
    const data = await api.get(url ?? path, {
      schema,
      query: Object.fromEntries(new URLSearchParams(query ?? '')),
    })
    expect(data).toBeTruthy()
    expect(error).not.toHaveBeenCalled()
  })

  it(' en el mock: la propiedad sin publicar y la foto que lo impide', async () => {
    signIn(true)
    const hidden = await api.get('/platform/moderation/properties', {
      schema: paginatedSchema(moderationPropertySummarySchema),
      query: { view: 'hidden' },
    })
    expect(hidden.items.map((p) => p.moderation.status)).toContain('blocked')
    const media = await api.get('/platform/moderation/media', {
      schema: paginatedSchema(moderationMediaItemSchema),
    })
    expect(media.items.some((m) => m.blocksPublication)).toBe(true)
  })

  it('otra cuenta: 404 como la API', async () => {
    signIn(false)
    await expect(
      api.get('/platform/overview', { schema: platformOverviewSchema }),
    ).rejects.toMatchObject({
      status: 404,
    })
  })
})
