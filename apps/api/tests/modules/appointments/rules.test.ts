import { describe, expect, it } from 'vitest'
import {
  appendNote,
  appointmentTransitionError,
  formatSlots,
  isWithinAvailability,
  localParts,
  safeTimezone,
} from '../../../src/modules/appointments/rules'

const MONDAY_9_12 = [{ dayOfWeek: 1, startTime: '09:00:00', endTime: '12:00:00' }]

describe('zona horaria y franjas del propietario', () => {
  it('localParts usa la zona del tenant (no la del servidor ni el offset del texto)', () => {
    // es lunes. 15:00Z = 10:00 en Bogotá (UTC-5).
    expect(localParts(new Date('2026-11-09T15:00:00Z'), 'America/Bogota')).toEqual({
      dayOfWeek: 1,
      hhmm: '10:00',
      ymd: '2026-11-09',
    })
    // 03:00Z del lunes = domingo 22:00 en Bogotá.
    expect(localParts(new Date('2026-11-09T03:00:00Z'), 'America/Bogota')).toMatchObject({
      dayOfWeek: 0,
      hhmm: '22:00',
    })
  })

  it('isWithinAvailability: inicio ≤ hora < fin, en la zona del tenant', () => {
    const tz = 'America/Bogota'
    expect(isWithinAvailability(new Date('2026-11-09T10:00:00-05:00'), tz, MONDAY_9_12)).toBe(true)
    expect(isWithinAvailability(new Date('2026-11-09T09:00:00-05:00'), tz, MONDAY_9_12)).toBe(true)
    expect(isWithinAvailability(new Date('2026-11-09T12:00:00-05:00'), tz, MONDAY_9_12)).toBe(false)
    expect(isWithinAvailability(new Date('2026-11-09T08:59:00-05:00'), tz, MONDAY_9_12)).toBe(false)
    // Mismo instante expresado en UTC: v1 leía "10:00" del texto y lo aceptaba (bug).
    expect(isWithinAvailability(new Date('2026-11-09T10:00:00Z'), tz, MONDAY_9_12)).toBe(false)
    // Otro día.
    expect(isWithinAvailability(new Date('2026-11-10T10:00:00-05:00'), tz, MONDAY_9_12)).toBe(false)
    // En otra zona el mismo instante cae en otra hora.
    expect(
      isWithinAvailability(new Date('2026-11-09T15:00:00Z'), 'America/Mexico_City', MONDAY_9_12),
    ).toBe(true)
  })

  it('safeTimezone y formatSlots', () => {
    expect(safeTimezone('Zona/Inexistente')).toBe('America/Bogota')
    expect(safeTimezone(null)).toBe('America/Bogota')
    expect(safeTimezone('Europe/Madrid')).toBe('Europe/Madrid')
    expect(
      formatSlots([{ dayOfWeek: 3, startTime: '14:00:00', endTime: '16:00:00' }, ...MONDAY_9_12]),
    ).toEqual([
      { day: 'Lunes', dayOfWeek: 1, start: '09:00', end: '12:00' },
      { day: 'Miércoles', dayOfWeek: 3, start: '14:00', end: '16:00' },
    ])
  })
})

describe('máquina de estados', () => {
  it('transiciones válidas e inválidas', () => {
    expect(appointmentTransitionError('confirm', 'scheduled')).toBeNull()
    expect(appointmentTransitionError('confirm', 'pending_approval')).toBeNull()
    expect(appointmentTransitionError('complete', 'confirmed')).toBeNull()
    expect(appointmentTransitionError('cancel', 'cancelled')).toBe(
      'No se puede cancelar una cita cancelada',
    )
    expect(appointmentTransitionError('complete', 'cancelled')).not.toBeNull()
    expect(appointmentTransitionError('approval', 'scheduled')).not.toBeNull()
    expect(appointmentTransitionError('update', 'completed')).not.toBeNull()
    expect(appointmentTransitionError('escalate', 'escalated')).not.toBeNull()
  })

  it('appendNote agrega sin sobrescribir', () => {
    expect(appendNote(null, 'a')).toBe('a')
    expect(appendNote('a', 'b')).toBe('a\nb')
    expect(appendNote('a', null)).toBe('a')
  })
})
