import { describe, expect, it } from 'vitest'
import type { AgentRunResult } from '../../../../src/integrations/ai/client'
import { turnCanBeRedone } from '../../../../src/modules/messaging/pipeline/superseded'

// qué respuestas se pueden descartar para contestar junto con un mensaje nuevo del cliente.

const result = (over: Partial<AgentRunResult> = {}): AgentRunResult => ({
  reply_text: 'Tenemos 7 apartamentos en venta…',
  media: [],
  actions_performed: [],
  escalated: false,
  context_update: null,
  usage: null,
  skipped_reason: null,
  fallback: false,
  ...over,
})

describe('turnCanBeRedone', () => {
  it('buscar, ver fichas, cupos, guardar datos del lead o preparar fotos se pueden repetir', () => {
    expect(turnCanBeRedone(result())).toBe(true)
    expect(
      turnCanBeRedone(
        result({ actions_performed: ['lead_updated', 'media_queued', 'menu_offered'] }),
      ),
    ).toBe(true)
  })

  it('lo que ya cambió algo afuera NO se descarta (cita, escalación, pausa, cierre, cancelación)', () => {
    for (const action of [
      'appointment_created',
      'appointment_cancelled',
      'appointment_rescheduled',
      'attendance_confirmed',
      'escalation_created',
      'conversation_paused',
      'close_suggested',
    ]) {
      expect(turnCanBeRedone(result({ actions_performed: ['lead_updated', action] })), action).toBe(
        false,
      )
    }
    expect(turnCanBeRedone(result({ escalated: true }))).toBe(false)
  })

  it('sin respuesta, respuesta vacía o turno omitido: no hay nada que descartar', () => {
    expect(turnCanBeRedone(null)).toBe(false)
    expect(turnCanBeRedone(result({ reply_text: '  ' }))).toBe(false)
    expect(turnCanBeRedone(result({ skipped_reason: 'no_reply' }))).toBe(false)
    expect(turnCanBeRedone(result({ skipped_reason: 'bot_paused' }))).toBe(false)
  })
})
