import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_TRACE_REASONING_MAX,
  assistantTraceSchema,
  messageSchema,
  realtimeEventResource,
  realtimeEventSchema,
  roleCanSee,
} from '../src'

/*
 * «pensando…»/«escribiendo…» del Empleado IA y su traza: forma de los eventos, a quién
 * llegan (matriz de eventos) y la traza dentro de los mensajes.
 */

const base = {
  id: '6f1c1f4e-8c1a-4d8e-9a55-2d7f0d6c1b10',
  tenantId: '0b8a8a4e-0000-4000-8000-000000000001',
  at: '2026-11-29T10:00:00.000Z',
}
const conv = '0b8a8a4e-0000-4000-8000-000000000002'

describe('conversation.typing con actor', () => {
  it('cliente y Empleado IA (con paso); paso desconocido o sin actor, no', () => {
    const ok = (data: unknown) =>
      realtimeEventSchema.safeParse({ ...base, type: 'conversation.typing', data }).success
    expect(ok({ conversationId: conv, actor: 'customer', state: 'composing' })).toBe(true)
    expect(
      ok({ conversationId: conv, actor: 'assistant', state: 'thinking', step: 'check_agenda' }),
    ).toBe(true)
    expect(
      ok({ conversationId: conv, actor: 'assistant', state: 'thinking', step: 'hackear' }),
    ).toBe(false)
    expect(ok({ conversationId: conv, state: 'composing' })).toBe(false)
  })

  it('matriz: la Bandeja la recibe quien ve conversaciones; la prueba, solo el admin', () => {
    expect(realtimeEventResource('conversation.typing')).toBe('conversations')
    expect(realtimeEventResource('assistant.test_activity')).toBe('assistant')
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      expect(roleCanSee(role, 'conversations')).toBe(true)
    }
    expect(roleCanSee('admin', 'assistant')).toBe(true)
    expect(roleCanSee('agent', 'assistant')).toBe(false)
    expect(roleCanSee('read_only', 'assistant')).toBe(false)
  })
})

describe('traza del turno', () => {
  const trace = {
    id: base.id,
    outcome: 'replied',
    reason: null,
    durationMs: 6200,
    steps: [
      { tool: 'buscar_propiedades', step: 'search_properties', ok: true, ms: 800, summary: '' },
    ],
    reasoning: 'Busca arriendo.',
    createdAt: base.at,
  }

  it('acota el razonamiento y va opcional dentro del mensaje', () => {
    expect(assistantTraceSchema.safeParse(trace).success).toBe(true)
    expect(
      assistantTraceSchema.safeParse({
        ...trace,
        reasoning: 'x'.repeat(ASSISTANT_TRACE_REASONING_MAX + 1),
      }).success,
    ).toBe(false)
    const msg = {
      id: base.id,
      conversationId: conv,
      role: 'assistant',
      content: 'Hola',
      whatsappMessageId: null,
      tokensUsed: 0,
      createdAt: base.at,
    }
    expect(messageSchema.safeParse(msg).success).toBe(true)
    expect(messageSchema.safeParse({ ...msg, assistantTrace: trace }).success).toBe(true)
  })
})
