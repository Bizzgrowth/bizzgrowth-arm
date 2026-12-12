import { describe, expect, it } from 'vitest'
import {
  approximateLabel,
  canShareAddress,
  shareableAddress,
} from '../../../src/modules/messaging/location-privacy'
import { ADDRESS_MASK, filterOutgoing } from '../../../src/modules/messaging/output-filter'

/*
 * / con ubicación aproximada el asistente NUNCA da la dirección exacta (filtro de
 * salida = última barrera, aunque la IA la hubiera conocido o inventado).
 */

const PRIVATE = 'Calle 85 # 12-30 Apto 501'

describe('filtro de salida: direcciones', () => {
  it('enmascara la dirección literal de una propiedad aproximada, en cualquier formato', () => {
    const replies = [
      `🏠 *Apto Chicó*\n📍 ${PRIVATE}, Chicó, Bogotá`,
      '📍 calle 85 #12-30 apto 501 (Chicó)',
      '📍 CALLE 85 No. 12-30, Chicó',
      '📍 Calle 85 N° 12 - 30, Chicó',
    ]
    for (const text of replies) {
      const r = filterOutgoing(text, { privateAddresses: [PRIVATE] })
      expect(r.text, text).toContain(ADDRESS_MASK)
      expect(r.text, text).not.toMatch(/12\s*-\s*30/)
      expect(r.findings.some((f) => f.kind === 'address')).toBe(true)
      // La zona y la ciudad sí salen.
      expect(r.text).toContain('Chicó')
    }
  })

  it('enmascara cualquier forma de dirección no permitida (la IA la reescribe o la inventa)', () => {
    const r = filterOutgoing(
      'Queda en la Cra 7 No. 72-41, cerca de la Av. 19 #100-20 y de la Transversal 5 # 3-2.',
    )
    expect(r.text).not.toMatch(/72-41|100-20|3-2/)
    expect(r.findings.filter((f) => f.kind === 'address')).toHaveLength(3)
  })

  it('deja la dirección de una propiedad exacta o con visita confirmada, y la que escribió el cliente', () => {
    const exact = 'Carrera 43A # 1-50'
    const r = filterOutgoing(`📍 ${exact}, El Poblado. Tu visita confirmada es en la ${PRIVATE}.`, {
      allowedAddresses: [exact, PRIVATE],
      privateAddresses: [],
    })
    expect(r.text).toContain(exact)
    expect(r.text).toContain(PRIVATE)
    expect(r.findings).toEqual([])
    const own = filterOutgoing('Perfecto, te busco algo cerca de la Calle 10 # 5-20.', {
      allowedText: 'vivo en la calle 10 #5-20',
    })
    expect(own.text).toContain('Calle 10 # 5-20')
  })

  it('no toca referencias, precios, horas ni "la 70 con 43"', () => {
    const text =
      'Ref: APT-085 · $450.000.000 · visita el 12/11 a las 3:00 p. m. · queda por la 70 con 43, Calle 85.'
    const r = filterOutgoing(text, { privateAddresses: [PRIVATE] })
    expect(r.text).toBe(text)
  })
})

describe('regla de ubicación del asistente', () => {
  it('aproximada: solo con visita confirmada; exacta: siempre', () => {
    const base = { address: PRIVATE, zone: 'Chicó', city: 'Bogotá' }
    expect(
      shareableAddress({ ...base, precision: 'approximate', confirmedVisit: false }),
    ).toBeNull()
    expect(shareableAddress({ ...base, precision: 'approximate', confirmedVisit: true })).toBe(
      PRIVATE,
    )
    expect(shareableAddress({ ...base, precision: 'exact', confirmedVisit: false })).toBe(PRIVATE)
    expect(canShareAddress({ precision: 'exact', confirmedVisit: false })).toBe(true)
    expect(shareableAddress({ address: '  ', precision: 'exact', confirmedVisit: true })).toBeNull()
    expect(approximateLabel('Chicó', 'Bogotá')).toBe('Chicó, Bogotá')
    expect(approximateLabel(null, 'Bogotá')).toBe('Bogotá')
  })
})
