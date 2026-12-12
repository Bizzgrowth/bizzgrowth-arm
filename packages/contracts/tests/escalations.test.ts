import { describe, expect, it } from 'vitest'
import { escalationReasonText } from '../src/escalations'

describe('escalationReasonText', () => {
  it('traduce códigos conocidos y heredados, humaniza otros y respeta el texto libre', () => {
    expect(escalationReasonText('user_request')).toBe('Solicitud del cliente')
    expect(escalationReasonText('cliente_solicita_humano')).toBe(
      'El cliente pidió hablar con una persona',
    )
    expect(escalationReasonText('fuga_de_agua')).toBe('Fuga de agua')
    expect(escalationReasonText('El cliente quiere negociar')).toBe('El cliente quiere negociar')
    expect(escalationReasonText('  ')).toBe('Sin motivo')
    expect(escalationReasonText(null)).toBe('Sin motivo')
  })
})
