import {
  botPauseResultSchema,
  leadBoardSchema,
  leadDetailSchema,
  leadListItemSchema,
  leadPropertyViewSchema,
  messagePageSchema,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { leads } from '@/mocks/handlers/crm-seed'
import { leadHandlers } from '@/mocks/handlers/leads'
import { leadConversationsQuery, whatsappChannelsQuery } from '../../../src/features/leads/queries'
import { createTestQueryClient } from '../../support/utils'

/** Los mocks de demostración cumplen los contratos (la web valida cada respuesta). */
const server = setupServer(...leadHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

describe('mocks de leads ↔ contratos', () => {
  it('tablero, listado y detalle', async () => {
    const board = await api.get('/v1/leads/board', { schema: leadBoardSchema })
    expect(board.columns).toHaveLength(7)
    expect(board.urgent.length).toBeGreaterThan(0)
    const page = await api.get('/v1/leads', {
      query: { status: 'new,qualified', pageSize: 5 },
      schema: paginatedSchema(leadListItemSchema),
    })
    expect(page.items.every((l) => ['new', 'qualified'].includes(l.status))).toBe(true)
    const first = leads[0]
    if (!first) throw new Error('sin datos')
    const detail = await api.get(`/v1/leads/${first.id}`, { schema: leadDetailSchema })
    expect(detail.computedScore.value).toBeGreaterThanOrEqual(0)
  })

  it('conversación paginada por cursor y vistas de propiedades', async () => {
    const first = leads[0]
    if (!first) throw new Error('sin datos')
    const convs = await api.get(`/v1/leads/${first.id}/conversations`, {
      schema: z.object({ items: z.array(z.object({ id: z.string() })) }),
    })
    const conv = convs.items[0]
    if (!conv) throw new Error('sin conversación')
    const p1 = await api.get(`/v1/conversations/${conv.id}/messages`, {
      query: { limit: 30 },
      schema: messagePageSchema,
    })
    expect(p1.items).toHaveLength(30)
    expect(p1.nextBefore).not.toBeNull()
    const p2 = await api.get(`/v1/conversations/${conv.id}/messages`, {
      query: { limit: 30, before: p1.nextBefore },
      schema: messagePageSchema,
    })
    expect((p2.items.at(-1)?.createdAt ?? '') < (p1.items[0]?.createdAt ?? '')).toBe(true)
    const views = await api.get(`/v1/leads/${leads[1]?.id}/property-views`, {
      schema: z.object({ items: z.array(leadPropertyViewSchema) }),
    })
    expect(Array.isArray(views.items)).toBe(true)
    const paused = await api.post(
      `/v1/leads/${first.id}/bot/pause`,
      { reason: 'prueba' },
      {
        schema: botPauseResultSchema,
      },
    )
    expect(paused.botPaused).toBe(true)
  })

  it('consultas con esquema: conversaciones y canales', async () => {
    const first = leads[0]
    if (!first) throw new Error('sin datos')
    const qc = createTestQueryClient()
    const convs = await qc.fetchQuery(leadConversationsQuery(first.id))
    expect(convs.items.length).toBeGreaterThan(0)
    const channels = await qc.fetchQuery(whatsappChannelsQuery())
    expect(channels.items[0]?.status).toBe('connected')
  })
})
