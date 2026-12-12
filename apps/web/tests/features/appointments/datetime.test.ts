import { describe, expect, it } from 'vitest'
import { isWithinAvailability } from '../../../src/features/appointments/components/date-time-picker'
import {
  addDays,
  addMonths,
  dayOfWeek,
  monthGridDays,
  periodTitle,
  startOfWeek,
  todayYmd,
  visibleRange,
  weekDays,
  zonedParts,
  zonedToIso,
} from '../../../src/features/appointments/datetime'

describe('fechas en la zona del tenant (Bogotá, UTC−5)', () => {
  it('convierte fecha y hora locales a ISO UTC', () => {
    expect(zonedToIso('2026-11-07', '10:00')).toBe('2026-11-07T15:00:00.000Z')
    expect(zonedToIso('2026-12-31', '21:30')).toBe('2027-01-01T02:30:00.000Z')
  })

  it('convierte ISO a fecha y hora locales (ida y vuelta)', () => {
    expect(zonedParts('2026-11-07T15:00:00.000Z')).toEqual({ date: '2026-11-07', time: '10:00' })
    expect(zonedParts('2026-11-08T03:15:00.000Z')).toEqual({ date: '2026-11-07', time: '22:15' })
    const iso = zonedToIso('2026-03-01', '07:45')
    expect(zonedParts(iso)).toEqual({ date: '2026-03-01', time: '07:45' })
  })

  it('respeta otras zonas', () => {
    expect(zonedToIso('2026-07-01', '12:00', 'Europe/Madrid')).toBe('2026-07-01T10:00:00.000Z')
  })

  it('hoy depende de la zona, no del navegador', () => {
    // 2026-11-08 03:00 UTC = 2026-11-07 22:00 en Bogotá
    expect(todayYmd('America/Bogota', new Date('2026-11-08T03:00:00Z'))).toBe('2026-11-07')
  })
})

describe('aritmética de calendario', () => {
  it('suma días y meses (con fin de mes)', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2026-03-15', -3)).toBe('2025-12-15')
  })

  it('la semana empieza el lunes', () => {
    expect(dayOfWeek('2026-11-07')).toBe(6) // sábado
    expect(startOfWeek('2026-11-07')).toBe('2026-11-02')
    expect(startOfWeek('2026-11-08')).toBe('2026-11-02') // domingo
    expect(weekDays('2026-11-04')).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
    ])
  })

  it('la cuadrícula mensual tiene 6 semanas desde el lunes previo al día 1', () => {
    const days = monthGridDays('2026-11-18')
    expect(days).toHaveLength(42)
    expect(days[0]).toBe('2026-10-26')
    expect(days[41]).toBe('2026-12-06')
  })

  it('el rango visible va de 00:00 del primer día a 00:00 del día siguiente al último', () => {
    expect(visibleRange('week', '2026-11-04')).toEqual({
      from: '2026-11-02T05:00:00.000Z',
      to: '2026-11-09T05:00:00.000Z',
    })
    expect(visibleRange('month', '2026-11-18')).toEqual({
      from: '2026-10-26T05:00:00.000Z',
      to: '2026-12-07T05:00:00.000Z',
    })
  })

  it('títulos de periodo', () => {
    expect(periodTitle('month', '2026-11-18')).toMatch(/^Noviembre de 2026$/i)
    expect(periodTitle('week', '2026-11-04')).toContain('2026')
  })
})

describe('disponibilidad del propietario', () => {
  const windows = [
    { dayOfWeek: 1, start: '14:00', end: '18:00' },
    { dayOfWeek: 6, start: '09:00', end: '12:00' },
  ]
  it('acepta solo franjas completas dentro del horario', () => {
    expect(isWithinAvailability(windows, '2026-11-02', '14:00', 60)).toBe(true) // lunes
    expect(isWithinAvailability(windows, '2026-11-02', '17:30', 60)).toBe(false) // se pasa
    expect(isWithinAvailability(windows, '2026-11-03', '15:00', 60)).toBe(false) // martes
    expect(isWithinAvailability(windows, '2026-11-07', '11:00', 60)).toBe(true) // sábado
  })
})
