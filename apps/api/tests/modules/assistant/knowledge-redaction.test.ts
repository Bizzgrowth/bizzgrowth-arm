import { describe, expect, it } from 'vitest'
import { redactInternal, redactKnowledge } from '../../../src/modules/assistant/knowledge'
import { filterOutgoing } from '../../../src/modules/messaging/output-filter'

// (SEC-29): datos privados que nunca llegan al modelo desde un documento ni salen al cliente.

describe('documentos de identidad en el filtro de salida', () => {
  const masked = (text: string, allowedText = '') => filterOutgoing(text, { allowedText })

  it.each([
    'Su cédula 52345678 quedó registrada',
    'C.C. 1.023.456.789 de Bogotá',
    'cc: 1023456789',
    'Cédula de ciudadanía No. 79.456.123',
    'NIT 900.123.456-7',
    'pasaporte 123456789',
    'documento de identidad número 1.045.678.901',
  ])('enmascara «%s»', (text) => {
    const r = masked(text)
    expect(r.text).toContain('[dato privado]')
    expect(r.text).not.toMatch(/\d{3}/)
    expect(r.findings.map((f) => f.kind)).toContain('id_number')
  })

  it('la cédula que el propio cliente escribió sí puede repetirse (registro de la visita)', () => {
    const r = masked('Listo, registré tu cédula 1.023.456.789', 'mi cédula es 1023456789')
    expect(r.text).toBe('Listo, registré tu cédula 1.023.456.789')
    expect(r.findings).toEqual([])
  })

  it('no toca precios, fechas, áreas ni referencias', () => {
    const text =
      'El documento del 2026-11-28 dice: canon $2.500.000, 85 m², Ref AU-102 y cuota de $610.000.000.'
    expect(masked(text)).toEqual({ text, findings: [] })
  })
})

describe('cifras internas en los fragmentos de conocimiento', () => {
  it('quita la frase con la cifra y conserva el resto', () => {
    expect(
      redactInternal(
        'Atendemos de 8 a 6. La comisión es del 3% sobre la venta. El precio mínimo es $580.000.000; se puede visitar el sábado.',
      ),
    ).toBe('Atendemos de 8 a 6. [dato interno] [dato interno] se puede visitar el sábado.')
    expect(redactInternal('Honorarios: 8 % del canon\nAdmitimos mascotas.')).toBe(
      '[dato interno]\nAdmitimos mascotas.',
    )
  })

  it('una mención sin cifras no se toca (política pública de comisión)', () => {
    const text = 'No compartimos comisión con otras inmobiliarias.'
    expect(redactInternal(text)).toBe(text)
  })

  it('redactKnowledge combina cifras internas, identidad y propietarios', () => {
    expect(
      redactKnowledge('Dueña: Marta Lucía Gómez, CC 52.345.678. Margen de negociación: 5%.', [
        'Marta Lucía Gómez',
      ]),
    ).toBe('Dueña: [dato privado], [dato privado]. [dato interno]')
  })
})
