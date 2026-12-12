import { describe, expect, it } from 'vitest'
import { needsPropertyUnavailableNotice } from '../src/appointments'
import { PROPERTY_TYPES } from '../src/enums'
import { PROPERTY_TYPE_LABELS, propertyTypeSchema } from '../src/properties'

const NOW = new Date('2026-11-08T12:00:00Z')
const future = '2026-11-10T15:00:00Z'
const past = '2026-11-01T15:00:00Z'

describe('needsPropertyUnavailableNotice', () => {
  it('cita futura y abierta con propiedad no activa → aviso', () => {
    for (const status of ['scheduled', 'confirmed', 'pending_approval']) {
      for (const p of ['inactive', 'sold', 'rented']) {
        expect(
          needsPropertyUnavailableNotice(
            { status, scheduledAt: future, property: { status: p } },
            NOW,
          ),
        ).toBe(true)
      }
    }
  })

  it('propiedad activa, sin propiedad, cita pasada o cerrada → sin aviso', () => {
    const base = { status: 'scheduled', scheduledAt: future, property: { status: 'sold' } }
    expect(needsPropertyUnavailableNotice({ ...base, property: { status: 'active' } }, NOW)).toBe(
      false,
    )
    expect(needsPropertyUnavailableNotice({ ...base, property: null }, NOW)).toBe(false)
    expect(needsPropertyUnavailableNotice({ ...base, scheduledAt: past }, NOW)).toBe(false)
    expect(needsPropertyUnavailableNotice({ ...base, scheduledAt: new Date(past) }, NOW)).toBe(
      false,
    )
    for (const status of ['completed', 'cancelled', 'no_show', 'escalated']) {
      expect(needsPropertyUnavailableNotice({ ...base, status }, NOW)).toBe(false)
    }
  })
})

describe('tipo de inmueble bodega', () => {
  it('`warehouse` es un tipo válido con etiqueta en español', () => {
    expect(PROPERTY_TYPES).toContain('warehouse')
    expect(propertyTypeSchema.parse('warehouse')).toBe('warehouse')
    expect(PROPERTY_TYPE_LABELS.warehouse).toBe('Bodega')
  })
})
