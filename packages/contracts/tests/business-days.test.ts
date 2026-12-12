import { describe, expect, it } from 'vitest'
import {
  addColombianBusinessDays,
  bogotaDate,
  colombianBusinessDaysBetween,
  colombianHolidays,
  DATA_REQUEST_TERMS,
  dataRequestDueOn,
  easterSunday,
  isColombianBusinessDay,
} from '../src'

/*
 * días hábiles colombianos para los plazos de la Ley 1581 (arts. 14–15). Los festivos se
 * comparan con el calendario oficial publicado de cada año (Ley 51 de 1983 + Semana Santa).
 */

describe('festivos de Colombia', () => {
  it('Pascua (algoritmo gregoriano)', () => {
    expect(easterSunday(2024)).toBe('2024-03-31')
    expect(easterSunday(2025)).toBe('2025-04-20')
    expect(easterSunday(2026)).toBe('2026-04-05')
    expect(easterSunday(2027)).toBe('2027-03-28')
  })

  it('2026: los 18 festivos oficiales', () => {
    expect(colombianHolidays(2026)).toEqual([
      '2026-01-01',
      '2026-01-12',
      '2026-03-23',
      '2026-04-02',
      '2026-04-03',
      '2026-05-01',
      '2026-05-18',
      '2026-06-08',
      '2026-06-15',
      '2026-06-29',
      '2026-07-20',
      '2026-08-07',
      '2026-08-17',
      '2026-10-12',
      '2026-11-02',
      '2026-11-16',
      '2026-12-08',
      '2026-12-25',
    ])
  })

  it('2025: San Pedro y Sagrado Corazón coinciden el 30 de junio (un solo festivo)', () => {
    const h = colombianHolidays(2025)
    expect(h).toHaveLength(17)
    expect(h).toEqual(
      expect.arrayContaining([
        '2025-01-06',
        '2025-03-24',
        '2025-04-17',
        '2025-04-18',
        '2025-06-02',
        '2025-06-23',
        '2025-06-30',
        '2025-08-18',
        '2025-10-13',
        '2025-11-03',
        '2025-11-17',
      ]),
    )
  })

  it('un festivo que ya cae en lunes no se mueve (12 oct 2026 es lunes)', () => {
    expect(colombianHolidays(2026)).toContain('2026-10-12')
    expect(colombianHolidays(2026)).not.toContain('2026-10-19')
  })
})

describe('días hábiles', () => {
  it('sábados, domingos y festivos no son hábiles', () => {
    expect(isColombianBusinessDay('2026-11-13')).toBe(true) // viernes
    expect(isColombianBusinessDay('2026-11-14')).toBe(false) // sábado
    expect(isColombianBusinessDay('2026-11-15')).toBe(false) // domingo
    expect(isColombianBusinessDay('2026-11-16')).toBe(false) // festivo (Cartagena)
    expect(isColombianBusinessDay('2026-11-17')).toBe(true)
  })

  it('el término se cuenta desde el día siguiente al recibo', () => {
    expect(addColombianBusinessDays('2026-11-10', 0)).toBe('2026-11-10')
    expect(addColombianBusinessDays('2026-11-10', 1)).toBe('2026-11-11')
    // 11, 12, 13, (14-16 no), 17, 18, 19, 20, 23, 24, 25
    expect(addColombianBusinessDays('2026-11-10', 10)).toBe('2026-11-25')
    // Recibido un sábado: el primer día hábil es el lunes siguiente.
    expect(addColombianBusinessDays('2026-11-21', 1)).toBe('2026-11-23')
  })

  it('cruza el fin de año con sus festivos (25 dic y 1 ene)', () => {
    // 24, (25 festivo), 26, 29, 30, 31 dic; (1 ene festivo); 2 ene
    expect(addColombianBusinessDays('2025-12-23', 6)).toBe('2026-01-02')
  })

  it('días hábiles que faltan (o de retraso)', () => {
    expect(colombianBusinessDaysBetween('2026-11-10', '2026-11-25')).toBe(10)
    expect(colombianBusinessDaysBetween('2026-11-25', '2026-11-25')).toBe(0)
    expect(colombianBusinessDaysBetween('2026-11-26', '2026-11-25')).toBe(-1)
  })

  it('fecha de Bogotá (UTC−5) de un instante', () => {
    expect(bogotaDate(new Date('2026-11-11T03:00:00Z'))).toBe('2026-11-10')
    expect(bogotaDate(new Date('2026-11-11T05:00:00Z'))).toBe('2026-11-11')
  })
})

describe('plazos de la Ley 1581 (arts. 14 y 15)', () => {
  it('consulta 10 (+5) y reclamo 15 (+8) días hábiles', () => {
    expect(DATA_REQUEST_TERMS).toEqual({
      query: { days: 10, extensionDays: 5 },
      claim: { days: 15, extensionDays: 8 },
    })
    expect(dataRequestDueOn('query', '2026-11-10')).toBe('2026-11-25')
    expect(dataRequestDueOn('query', '2026-11-10', true)).toBe('2026-12-02')
    expect(dataRequestDueOn('claim', '2026-11-10')).toBe('2026-12-02')
    // 15 + 8 = 23 hábiles: el 8 de diciembre es festivo.
    expect(dataRequestDueOn('claim', '2026-11-10', true)).toBe('2026-12-15')
  })
})
