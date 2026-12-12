import { ownerAvailabilitySummarySchema } from '@inmobiliaria/contracts'
import { QueryClient } from '@tanstack/react-query'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api } from '@/lib/api-client'
import { owners, properties } from '@/mocks/handlers/crm-seed'
import { ownerHandlers } from '@/mocks/handlers/owners'
import { ownerDetailQuery, ownerListQuery } from '../../../src/features/owners/queries'

const server = setupServer(...ownerHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('mocks de propietarios ↔ contratos', () => {
  it('el listado y el detalle cumplen los esquemas del contrato', async () => {
    const client = qc()
    const page = await client.fetchQuery(ownerListQuery({ approval: 'yes' }))
    expect(page.items.length).toBeGreaterThan(0)
    expect(page.items.every((o) => o.requiresVisitApproval)).toBe(true)
    const first = page.items[0]
    if (!first) throw new Error('sin datos')
    const detail = await client.fetchQuery(ownerDetailQuery(first.id))
    expect(detail.availability.length).toBeGreaterThan(0)
  })

  it('resumen de disponibilidad del propietario de una propiedad', async () => {
    const owner = owners.find((o) => o.requiresVisitApproval && o.availability.length > 0)
    const prop = properties.find((p) => p.ownerId === owner?.id)
    if (!prop) throw new Error('sin propiedad con propietario que aprueba')
    const summary = await api.get(`/v1/properties/${prop.id}/owner-availability`, {
      schema: ownerAvailabilitySummarySchema,
    })
    expect(summary.requiresApproval).toBe(true)
    expect(summary.slots[0]?.day).toMatch(/^[A-ZÁÉÍÓÚ]/)
  })

  it('PUT de disponibilidad rechaza franjas que se cruzan', async () => {
    const owner = owners[0]
    if (!owner) throw new Error('sin datos')
    await expect(
      api.put(`/v1/owners/${owner.id}/availability`, {
        slots: [
          { dayOfWeek: 1, startTime: '09:00', endTime: '12:00' },
          { dayOfWeek: 1, startTime: '11:00', endTime: '13:00' },
        ],
      }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' })
  })
})
