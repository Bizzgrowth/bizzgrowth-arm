import { describe, expect, it } from 'vitest'
import { HIDDEN_NUMBER, leadContactLine, leadDisplayName } from '../../../src/features/leads/labels'

describe('cliente de WhatsApp con el número oculto', () => {
  it('lista y ficha muestran «Número oculto por WhatsApp» y el nombre que dio', () => {
    const lead = { name: 'Carolina', phone: null, phoneHidden: true, channel: 'whatsapp' }
    expect(leadDisplayName(lead)).toBe('Carolina')
    expect(leadContactLine(lead)).toBe(HIDDEN_NUMBER)
    expect(leadContactLine({ ...lead, channelHandle: '@caro.ruiz' })).toBe(
      `@caro.ruiz · ${HIDDEN_NUMBER}`,
    )
  })

  it('sin nombre: su @usuario o «Cliente de WhatsApp» (nunca un identificador interno)', () => {
    const lead = { name: null, phone: null, phoneHidden: true, channel: 'whatsapp' }
    expect(leadDisplayName(lead)).toBe('Cliente de WhatsApp')
    expect(leadDisplayName({ ...lead, channelHandle: '@caro.ruiz' })).toBe('@caro.ruiz')
  })

  it('con teléfono no cambia nada', () => {
    const lead = { name: 'Ana', phone: '+573001234567', phoneHidden: false, channel: 'whatsapp' }
    expect(leadContactLine(lead)).not.toContain('oculto')
  })
})
