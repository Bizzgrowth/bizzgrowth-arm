import { describe, expect, it } from 'vitest'
import type { AgentRunResult } from '../../../../src/integrations/ai/client'
import {
  needsPromisedEscalation,
  promisedReason,
  promisesHandoff,
} from '../../../../src/modules/messaging/pipeline/promised-escalation'

/*
 * (campaña P5) — Red de seguridad: «ya escalé» sin la escalación. Textos reales de
 * A19/A20 (flash-lite) y ofertas que NO deben disparar.
 */

const result = (reply_text: string, extra: Partial<AgentRunResult> = {}): AgentRunResult => ({
  reply_text,
  media: [],
  actions_performed: [],
  escalated: false,
  context_update: null,
  usage: { tokens_in: 1, tokens_out: 1, model: 'x' },
  skipped_reason: null,
  fallback: false,
  ...extra,
})

describe('promesa de traspaso', () => {
  it('afirmaciones reales de la campaña', () => {
    expect(
      promisesHandoff('Ya escalé tu solicitud para que un asesor se comunique contigo el lunes.'),
    ).toBe(true)
    expect(promisesHandoff('Ya mismo estoy escalando tu caso 🙏')).toBe(true)
    expect(promisesHandoff('Listo, ya le avisé al equipo.')).toBe(true)
    expect(promisesHandoff('Un asesor se comunicará contigo el lunes a las 8 a. m.')).toBe(true)
  })
  it('ofertas, preguntas y datos no son promesas', () => {
    expect(promisesHandoff('Si quieres, un asesor te acompaña con el banco.')).toBe(false)
    expect(promisesHandoff('¿Quieres que un asesor te contacte?')).toBe(false)
    expect(promisesHandoff('El 406 vale $425.000.000.')).toBe(false)
  })
  it('tras agendar, «el asesor te contactará para confirmar la visita» es cierto', () => {
    const t = 'Quedó solicitada. Un asesor te contactará para confirmar la visita.'
    expect(promisesHandoff(t)).toBe(true)
    expect(promisesHandoff(t, ['appointment_created'])).toBe(false)
  })
})

describe('cuándo crearla', () => {
  it('promesa sin escalación → sí', () => {
    expect(needsPromisedEscalation(result('Ya escalé tu caso.'))).toBe(true)
  })
  it('ya escaló, es la contingencia o no promete nada → no', () => {
    expect(
      needsPromisedEscalation(
        result('Ya escalé tu caso.', { actions_performed: ['escalation_created'] }),
      ),
    ).toBe(false)
    expect(needsPromisedEscalation(result('Ya escalé tu caso.', { escalated: true }))).toBe(false)
    expect(
      needsPromisedEscalation(result('Ya le paso tu mensaje a un asesor.', { fallback: true })),
    ).toBe(false)
    expect(needsPromisedEscalation(result('Te cuento del 305.'))).toBe(false)
    expect(needsPromisedEscalation(null)).toBe(false)
  })
  it('motivo según lo que pidió el cliente', () => {
    expect(promisedReason('quiero hablar con una persona real, no con un bot')).toBe('user_request')
    expect(promisedReason('pésimo servicio, llevo 3 dias esperando')).toBe('complaint')
    expect(promisedReason('cuánto es la administración?')).toBe('complex_question')
  })
})
