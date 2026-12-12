import { PUBLIC_SIMILAR_LIMIT, publicSimilarSchema } from '@inmobiliaria/contracts'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api, isApiError } from '@/lib/api-client'
import { publicHandlers } from '@/mocks/handlers/public'
import { properties } from '@/mocks/handlers/public/catalog-data'

/** El mock de "Inmuebles similares" cumple el contrato de la API. */
const server = setupServer(...publicHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

describe('mock de inmuebles similares ↔ contrato', () => {
  it('hasta 6 de la misma inmobiliaria, sin el propio, con la forma de las tarjetas', async () => {
    const ref = properties[0]
    if (!ref) throw new Error('sin datos de demostración')
    const data = await api.get(`/public/catalog/demo/properties/${ref.id}/similar`, {
      schema: publicSimilarSchema,
    })
    expect(data.items.length).toBeGreaterThan(0)
    expect(data.items.length).toBeLessThanOrEqual(PUBLIC_SIMILAR_LIMIT)
    expect(data.items.some((p) => p.id === ref.id)).toBe(false)
    expect(new Set(data.items.map((p) => p.tenant.slug))).toEqual(new Set(['demo']))
  })

  it('inmobiliaria o inmueble inexistente → 404', async () => {
    const ref = properties[0]
    const err = await api
      .get(`/public/catalog/no-existe/properties/${ref?.id}/similar`)
      .catch((e: unknown) => e)
    expect(isApiError(err) && err.status).toBe(404)
  })
})
