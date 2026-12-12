import { describe, expect, it } from 'vitest'
import { clientCancellationText } from '../../../src/modules/messaging/appointments'

describe('mensaje al cliente al cancelar su visita', () => {
  const base = { title: 'Apto Laureles', when: 'lunes 10 de noviembre, 10:00' }

  it('motivo normal: se reprograma con un asesor', () => {
    const t = clientCancellationText({
      ...base,
      reason: 'El asesor tuvo un imprevisto',
      propertyUnavailable: false,
    })
    expect(t).toContain('Motivo: El asesor tuvo un imprevisto.')
    expect(t).toContain('reprogramarla')
  })

  it('propiedad ya no disponible (por estado o por el motivo): ofrece opciones similares', () => {
    for (const t of [
      clientCancellationText({
        ...base,
        reason: 'La propiedad ya no está disponible',
        propertyUnavailable: false,
      }),
      clientCancellationText({ ...base, reason: 'Sin motivo', propertyUnavailable: true }),
    ]) {
      expect(t).toContain('ya no está disponible')
      expect(t).toContain('opciones similares')
      expect(t).not.toContain('reprogramarla')
    }
  })

  it('sin motivo: no muestra "Sin motivo"', () => {
    const t = clientCancellationText({ ...base, reason: 'Sin motivo', propertyUnavailable: false })
    expect(t).not.toContain('Motivo:')
  })
})
