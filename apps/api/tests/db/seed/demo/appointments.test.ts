import { describe, expect, it } from 'vitest'
import { todaySlot } from '../../../../src/db/seed/demo/appointments'

/** Hora local de Bogotá (UTC-5) de una fecha en ms. */
const bogota = (ms: number) => new Date(ms - 5 * 3_600_000).getUTCHours()
const at = (iso: string) => new Date(iso).getTime()

describe('cita de hoy del seed demo ', () => {
  it('sembrando de madrugada queda a las 9 a. m. de Bogotá, no a las 3 a. m.', () => {
    const base = at('2026-11-10T05:36:00Z') // 00:36 en Bogotá
    const slot = todaySlot(base)
    expect(slot).not.toBeNull()
    expect(bogota(slot as number)).toBe(9)
    expect(new Date(slot as number).toISOString()).toBe('2026-11-10T14:00:00.000Z')
  })

  it('a media mañana: la siguiente hora en punto, al menos 1 h después', () => {
    const base = at('2026-11-10T15:20:00Z') // 10:20 en Bogotá
    const slot = todaySlot(base) as number
    expect(bogota(slot)).toBe(12)
    expect(new Date(slot).getUTCMinutes()).toBe(0)
    expect(slot - base).toBeGreaterThanOrEqual(3_600_000)
  })

  it('de noche no hay cita de hoy (ya no cabe en horario de oficina)', () => {
    expect(todaySlot(at('2026-11-10T22:30:00Z'))).toBeNull() // 17:30 en Bogotá
    expect(todaySlot(at('2026-11-11T04:07:00Z'))).toBeNull() // 23:07 en Bogotá
  })
})
