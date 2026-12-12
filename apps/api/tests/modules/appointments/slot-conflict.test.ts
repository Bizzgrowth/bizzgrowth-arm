import { describe, expect, it } from 'vitest'
import { isSlotConflict } from '../../../src/modules/appointments/agenda'

/** Error tal como lo entrega postgres.js, envuelto como lo hace Drizzle. */
const pg = (code: string, constraint_name?: string) => ({
  cause: { code, message: `error ${code}`, constraint_name },
})

describe('isSlotConflict (un cupo, una cita)', () => {
  it('EXCLUDE de asesor o inmueble = cupo ocupado; otro EXCLUDE no', () => {
    expect(isSlotConflict(pg('23P01', 'appointments_advisor_no_overlap'))).toBe(true)
    expect(isSlotConflict(pg('23P01', 'appointments_property_no_overlap'))).toBe(true)
    expect(isSlotConflict(pg('23P01', 'otra_restriccion'))).toBe(false)
  })

  it('40P01 (dos solicitudes al mismo cupo a la vez) también es cupo ocupado', () => {
    expect(isSlotConflict(pg('40P01'))).toBe(true)
  })

  it('otros errores no se disfrazan de cupo ocupado', () => {
    expect(isSlotConflict(pg('23505', 'x'))).toBe(false)
    expect(isSlotConflict(new Error('otra cosa'))).toBe(false)
  })
})
