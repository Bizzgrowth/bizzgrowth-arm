import { describe, expect, it } from 'vitest'
import { latestAllowed, withinContactHours } from '../../../src/modules/messaging/contact-hours'

/* franja de la Ley 2300 de 2023 para los avisos que inicia la inmobiliaria. */

const bogota = (iso: string) => withinContactHours(new Date(iso), { timeZone: 'America/Bogota' })

describe('franja de la Ley 2300 de 2023 (mensajes proactivos)', () => {
  it('lunes a viernes de 7:00 a 19:00 (hora local)', () => {
    expect(bogota('2026-11-10T06:59:00-05:00')).toBe(false)
    expect(bogota('2026-11-10T07:00:00-05:00')).toBe(true)
    expect(bogota('2026-11-10T18:59:00-05:00')).toBe(true)
    expect(bogota('2026-11-10T19:00:00-05:00')).toBe(false)
  })

  it('sábados de 8:00 a 15:00; nunca domingos', () => {
    expect(bogota('2026-11-14T07:30:00-05:00')).toBe(false)
    expect(bogota('2026-11-14T08:00:00-05:00')).toBe(true)
    expect(bogota('2026-11-14T15:00:00-05:00')).toBe(false)
    expect(bogota('2026-11-15T10:00:00-05:00')).toBe(false)
  })

  it('nunca festivos de Colombia (mismo calendario que contracts/business-days.ts)', () => {
    expect(bogota('2026-11-16T10:00:00-05:00')).toBe(false) // Independencia de Cartagena (lunes)
    expect(bogota('2026-12-08T10:00:00-05:00')).toBe(false)
    expect(bogota('2026-11-17T10:00:00-05:00')).toBe(true)
  })

  it('usa la zona de la inmobiliaria; fuera de Colombia no aplica el calendario de festivos', () => {
    const at = new Date('2026-11-16T13:00:00Z') // 8:00 en Bogotá, 7:00 en Ciudad de México
    expect(withinContactHours(at, { timeZone: 'America/Bogota', country: 'CO' })).toBe(false)
    expect(withinContactHours(at, { timeZone: 'America/Mexico_City', country: 'MX' })).toBe(true)
  })
})

describe('latestAllowed', () => {
  const opts = { timeZone: 'America/Bogota' }
  it('el último minuto permitido hacia atrás (de la noche del domingo al sábado antes de las 15:00)', () => {
    const r = latestAllowed(
      new Date('2026-11-12T08:00:00-05:00'),
      new Date('2026-11-15T20:00:00-05:00'),
      opts,
    )
    expect(r?.toISOString()).toBe(new Date('2026-11-14T14:59:00-05:00').toISOString())
  })

  it('null si en todo el intervalo no hay franja', () => {
    expect(
      latestAllowed(
        new Date('2026-11-15T09:00:00-05:00'),
        new Date('2026-11-15T12:00:00-05:00'),
        opts,
      ),
    ).toBeNull()
  })
})
