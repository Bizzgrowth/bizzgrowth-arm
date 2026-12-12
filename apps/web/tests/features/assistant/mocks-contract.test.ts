import { dashboardChatAnswerSchema, dashboardChatMessageSchema } from '@inmobiliaria/contracts'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { dashboardHandlers } from '@/mocks/handlers/dashboard'

/* Los mocks MSW del chat (modo demo sin API) cumplen el contrato que valida el asistente. */

// Los handlers del dashboard arrastran los de escalaciones (SSE de msw exige EventSource al
// construirse); happy-dom no lo trae: basta una clase vacía antes de importar.
vi.hoisted(() => {
  if (typeof globalThis.EventSource === 'undefined') {
    Object.assign(globalThis, { EventSource: class {} })
  }
})

const server = setupServer(...dashboardHandlers)
beforeAll(() => server.listen())
afterAll(() => server.close())

describe('mocks del asistente IA ↔ contratos', () => {
  it('POST /v1/dashboard/chat y GET /v1/dashboard/chat/history cumplen sus esquemas', async () => {
    localStorage.setItem(
      'inmo-mock-db-v2',
      JSON.stringify({
        sessionUserId: 'u1',
        users: [{ id: 'u1', role: 'admin', name: 'Ana', email: 'ana@demo.co' }],
      }),
    )
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const answer = await api.post(
      '/v1/dashboard/chat',
      { message: '¿Cuántos leads llegaron?' },
      { schema: dashboardChatAnswerSchema },
    )
    expect(answer.response.length).toBeGreaterThan(0)
    const history = await api.get('/v1/dashboard/chat/history', {
      schema: z.object({ messages: z.array(dashboardChatMessageSchema) }),
    })
    expect(history.messages.at(-1)?.role).toBe('assistant')
    expect(error).not.toHaveBeenCalled()
  })
})
