import { describe, expect, it } from 'vitest'
import { periodRange, rangeBounds } from '../../../src/modules/copilot/dates'
import {
  detectPeriod,
  periodText,
  resolvePeriod,
  withAskedPeriod,
} from '../../../src/modules/copilot/period'

/*
 * Cálculo ÚNICO de periodos del copiloto (en el servidor, zona de la inmobiliaria) y la red
 * de seguridad que aplica el periodo que nombra el pedido cuando la consulta llegó sin él.
 */

const TZ = 'America/Bogota'
// Miércoles 10 de marzo de 2027, 3:00 p. m. en Bogotá.
const WED = new Date('2027-03-10T15:00:00-05:00')
const ctx = (now: Date) => ({ now, timezone: TZ })

describe('periodRange: cada periodo con nombre', () => {
  const r = (p: Parameters<typeof periodRange>[0], mode?: 'agenda' | 'activity', now = WED) =>
    periodRange(p, now, TZ, mode)

  it('días sueltos', () => {
    expect(r('today')).toEqual({ from: '2027-03-10', to: '2027-03-10' })
    expect(r('yesterday')).toEqual({ from: '2027-03-09', to: '2027-03-09' })
    expect(r('tomorrow')).toEqual({ from: '2027-03-11', to: '2027-03-11' })
  })

  it('semanas de lunes a domingo; agenda = de hoy al domingo, actividad = del lunes a hoy', () => {
    expect(r('this_week')).toEqual({ from: '2027-03-10', to: '2027-03-14' })
    expect(r('this_week', 'activity')).toEqual({ from: '2027-03-08', to: '2027-03-10' })
    expect(r('last_week')).toEqual({ from: '2027-03-01', to: '2027-03-07' })
    expect(r('next_week')).toEqual({ from: '2027-03-15', to: '2027-03-21' })
  })

  it('se respeta: el sábado, «esta semana» de la agenda es la que viene', () => {
    const sat = new Date('2027-03-13T20:00:00-05:00')
    expect(r('this_week', 'agenda', sat)).toEqual({ from: '2027-03-13', to: '2027-03-21' })
    // …pero «¿cómo nos fue esta semana?» el sábado es la que termina (lunes a sábado).
    expect(r('this_week', 'activity', sat)).toEqual({ from: '2027-03-08', to: '2027-03-13' })
    const sun = new Date('2027-03-14T10:00:00-05:00')
    expect(r('this_week', 'activity', sun)).toEqual({ from: '2027-03-08', to: '2027-03-14' })
    expect(r('last_week', 'activity', sun)).toEqual({ from: '2027-03-01', to: '2027-03-07' })
  })

  it('meses y últimos N días', () => {
    expect(r('this_month')).toEqual({ from: '2027-03-10', to: '2027-03-31' })
    expect(r('this_month', 'activity')).toEqual({ from: '2027-03-01', to: '2027-03-10' })
    expect(r('last_month')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(r('last_7_days')).toEqual({ from: '2027-03-04', to: '2027-03-10' })
    expect(r('last_30_days')).toEqual({ from: '2027-02-09', to: '2027-03-10' })
    // Enero: el mes pasado es diciembre del año anterior.
    const jan = new Date('2027-01-05T09:00:00-05:00')
    expect(r('last_month', 'activity', jan)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })
})

describe('bordes de medianoche y zona horaria', () => {
  it('a las 11:30 p. m. de Bogotá (ya es mañana en UTC) «hoy» sigue siendo el día local', () => {
    const late = new Date('2027-03-10T23:30:00-05:00')
    expect(late.toISOString().slice(0, 10)).toBe('2027-03-11')
    expect(periodRange('today', late, TZ)).toEqual({ from: '2027-03-10', to: '2027-03-10' })
  })

  it('a las 12:05 a. m. «ayer» es el día local anterior', () => {
    const early = new Date('2027-03-10T00:05:00-05:00')
    expect(periodRange('yesterday', early, TZ)).toEqual({ from: '2027-03-09', to: '2027-03-09' })
  })

  it('los instantes van de medianoche local a medianoche local (fin excluido)', () => {
    const b = rangeBounds({ from: '2027-03-10', to: '2027-03-10' }, TZ)
    expect(b.since.toISOString()).toBe('2027-03-10T05:00:00.000Z')
    expect(b.until.toISOString()).toBe('2027-03-11T05:00:00.000Z')
    // Otra zona: Madrid (UTC+1 en marzo antes del cambio de hora).
    const m = rangeBounds({ from: '2027-03-10', to: '2027-03-10' }, 'Europe/Madrid')
    expect(m.since.toISOString()).toBe('2027-03-09T23:00:00.000Z')
  })
})

describe('detectPeriod: lo que dice la persona', () => {
  const d = (t: string) => detectPeriod(t, ctx(WED))
  it.each([
    ['y hoy hoy cuántos llegaron?', { period: 'today' }],
    ['hoy ha llegado algún nuevo mensaje', { period: 'today' }],
    ['¿y ayer?', { period: 'yesterday' }],
    ['¿cómo nos fue esta semana?', { period: 'this_week' }],
    ['qué tal la semana pasada', { period: 'last_week' }],
    ['citas de la próxima semana', { period: 'next_week' }],
    ['cuántos clientes este mes', { period: 'this_month' }],
    ['y el mes pasado?', { period: 'last_month' }],
    ['últimos 7 días', { period: 'last_7_days' }],
    ['¿quién escribió esta mañana?', { period: 'today' }],
    ['citas de mañana', { period: 'tomorrow' }],
    ['desde el lunes cuántos llegaron', { from: '2027-03-08', to: '2027-03-10' }],
    ['desde ayer', { from: '2027-03-09', to: '2027-03-10' }],
    ['antier', { from: '2027-03-08', to: '2027-03-08' }],
  ])('«%s»', (text, out) => {
    expect(d(text)).toEqual(out)
  })

  it('sin periodo → null («por la mañana» es una franja, no mañana)', () => {
    expect(d('¿qué clientes tenemos?')).toBeNull()
    expect(d('agenda la visita por la mañana')).toBeNull()
  })

  it('«desde el miércoles» un miércoles = solo hoy', () => {
    expect(d('desde el miércoles')).toEqual({ from: '2027-03-10', to: '2027-03-10' })
  })
})

describe('resolvePeriod y periodText', () => {
  it('period en español también vale; uno que no se entiende = bad', () => {
    expect(resolvePeriod(ctx(WED), { period: 'hoy' }, 'activity')).toMatchObject({
      from: '2027-03-10',
      named: 'today',
    })
    expect(resolvePeriod(ctx(WED), { period: 'cuando sea' }, 'activity')).toBe('bad')
    expect(resolvePeriod(ctx(WED), {}, 'activity')).toBeNull()
  })

  it('from/to explícitos (con tope) y date', () => {
    expect(resolvePeriod(ctx(WED), { from: '2027-03-05', to: '2027-03-01' }, 'activity')).toEqual({
      from: '2027-03-01',
      to: '2027-03-05',
      named: null,
    })
    expect(resolvePeriod(ctx(WED), { date: '2027-03-02' }, 'agenda')).toEqual({
      from: '2027-03-02',
      to: '2027-03-02',
      named: null,
    })
  })

  it('encabezado legible', () => {
    const today = resolvePeriod(ctx(WED), { period: 'today' }, 'activity')
    if (!today || today === 'bad') throw new Error('periodo')
    expect(periodText(today, TZ)).toBe('hoy (miércoles, 10 de marzo)')
  })
})

describe('withAskedPeriod: red de seguridad', () => {
  const op = (action: string, params: Record<string, unknown> = {}) => ({ action, params })
  it('consulta sin fecha + pedido con periodo → se aplica el del texto', () => {
    const r = withAskedPeriod(op('stats'), 'y hoy hoy cuántos llegaron?', ctx(WED))
    expect(r).toMatchObject({ applied: true, params: { period: 'today' } })
  })

  it('si la consulta ya trae periodo, no se toca', () => {
    const r = withAskedPeriod(op('list_leads', { period: 'this_week' }), 'hoy', ctx(WED))
    expect(r).toMatchObject({ applied: false, params: { period: 'this_week' } })
  })

  it('consultas sin periodo (ficha de un apartamento) nunca lo reciben', () => {
    const r = withAskedPeriod(op('property_details', { property: 'P1' }), 'hoy', ctx(WED))
    expect(r.applied).toBe(false)
  })

  it('el historial lo recibe como date_from/date_to', () => {
    const r = withAskedPeriod(op('change_history'), 'qué cambié desde el lunes', ctx(WED))
    expect(r.params).toEqual({ date_from: '2027-03-08', date_to: '2027-03-10' })
  })
})
