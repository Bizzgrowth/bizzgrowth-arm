import { colombianHolidays } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  type AdvisorAgenda,
  allFreeSlots,
  checkSchedule,
  checkSlot,
  type SlotInput,
} from '../../../src/modules/appointments/availability'
import { dayBreakdown } from '../../../src/modules/appointments/day-breakdown'

/*
 * capas nuevas de la agenda (función pura): horario de visitas del inmueble (sala de
 * ventas), fechas especiales cerradas y aperturas especiales (domingo de feria), y la vista del
 * panel (`dayBreakdown`) con la MISMA regla que el asistente. Lunes 23 de noviembre de 2026.
 */

const TZ = 'America/Bogota'
const at = (iso: string) => new Date(iso)
const TEAM = [1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, start: '08:00', end: '18:00' }))

const advisor = (over: Partial<AdvisorAgenda> = {}): AdvisorAgenda => ({
  id: 'asesor-1',
  windows: TEAM,
  busy: [],
  visitsByDay: new Map(),
  ...over,
})

function input(over: Partial<SlotInput> = {}, rules: Partial<SlotInput['rules']> = {}): SlotInput {
  return {
    rules: {
      timezone: TZ,
      durationMinutes: 60,
      bufferMinutes: 15,
      minNoticeHours: 2,
      horizonDays: 14,
      stepMinutes: 30,
      closedDates: new Set(colombianHolidays(2026)),
      specialOpen: new Map(),
      ...rules,
    },
    now: at('2026-11-23T09:00:00-05:00'),
    ownerWindows: [],
    propertyWindows: [],
    propertyBusy: [],
    advisors: [advisor()],
    ...over,
  }
}

// Sala de ventas: solo jueves y sábado de 10:00 a 13:00.
const SALA = [4, 6].map((d) => ({ dayOfWeek: d, start: '10:00', end: '13:00' }))

describe('horario de visitas del inmueble', () => {
  it('restringe a sus días y franjas, además del horario del asesor', () => {
    const i = input({ propertyWindows: SALA })
    expect(checkSlot(i, at('2026-11-24T10:00:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
    expect(checkSlot(i, at('2026-11-26T10:00:00-05:00'))).toMatchObject({ ok: true })
    // 12:30 + 60 min se sale de las 13:00.
    expect(checkSlot(i, at('2026-11-26T12:30:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
    const days = new Set(allFreeSlots(i).map((s) => s.ymd))
    expect(
      [...days].every((d) => ['2026-11-26', '2026-11-28', '2026-12-03', '2026-12-05'].includes(d)),
    ).toBe(true)
  })

  it('sin horario propio no agrega restricción (manda el del asesor)', () => {
    expect(checkSlot(input(), at('2026-11-24T15:00:00-05:00'))).toMatchObject({ ok: true })
  })
})

describe('fechas especiales', () => {
  it('un día cerrado (como el 24 de diciembre) no ofrece nada', () => {
    const i = input({}, { closedDates: new Set(['2026-11-26']) })
    expect(checkSlot(i, at('2026-11-26T10:00:00-05:00'))).toMatchObject({ reason: 'closed_day' })
    expect(allFreeSlots(i).some((s) => s.ymd === '2026-11-26')).toBe(false)
  })

  it('una apertura especial abre un domingo con SU franja (equipo, asesor e inmueble no mandan)', () => {
    const specialOpen = new Map([['2026-11-29', { start: '10:00', end: '14:00' }]])
    const i = input({ propertyWindows: SALA }, { specialOpen })
    expect(checkSlot(i, at('2026-11-29T10:00:00-05:00'))).toMatchObject({ ok: true })
    expect(checkSlot(i, at('2026-11-29T13:30:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
    expect(checkSlot(i, at('2026-11-29T09:00:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
    const sunday = allFreeSlots(i).filter((s) => s.ymd === '2026-11-29')
    expect(sunday.map((s) => s.start.toISOString())).toEqual([
      '2026-11-29T15:00:00.000Z',
      '2026-11-29T15:30:00.000Z',
      '2026-11-29T16:00:00.000Z',
      '2026-11-29T16:30:00.000Z',
      '2026-11-29T17:00:00.000Z',
      '2026-11-29T17:30:00.000Z',
      '2026-11-29T18:00:00.000Z',
    ])
  })

  it('la apertura abre aunque sea festivo, pero el propietario y los bloqueos siguen mandando', () => {
    // 8 de diciembre (festivo) con feria 9–12; el propietario solo atiende los martes 10–11.
    const specialOpen = new Map([['2026-12-08', { start: '09:00', end: '12:00' }]])
    const owner = [{ dayOfWeek: 2, start: '10:00', end: '11:00' }]
    const blocked = advisor({
      busy: [
        {
          start: at('2026-12-08T09:00:00-05:00').getTime(),
          end: at('2026-12-08T10:00:00-05:00').getTime(),
        },
      ],
    })
    const i = input({ ownerWindows: owner, advisors: [blocked] }, { specialOpen, horizonDays: 20 })
    expect(checkSlot(i, at('2026-12-08T10:00:00-05:00'))).toMatchObject({ ok: true })
    expect(checkSlot(i, at('2026-12-08T11:00:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
    expect(checkSchedule(i, at('2026-12-08T09:00:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
  })

  it('sin asesores activos no hay cupos (nunca una cita sin asesor)', () => {
    expect(checkSlot(input({ advisors: [] }), at('2026-11-24T10:00:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
  })
})

describe('dayBreakdown (vista del panel)', () => {
  it('horario efectivo, horas libres y ocupadas con la misma regla que el asistente', () => {
    const busy = [
      {
        start: at('2026-11-26T10:00:00-05:00').getTime(),
        end: at('2026-11-26T11:15:00-05:00').getTime(),
      },
    ]
    const i = input({ propertyWindows: SALA, advisors: [advisor({ busy })] })
    const day = dayBreakdown(i, '2026-11-26')
    expect(day.windows).toEqual([{ start: '10:00', end: '13:00' }])
    expect(day.free).toEqual(['11:30', '12:00'])
    expect(day.taken).toBe(3)
    const freeOfAssistant = allFreeSlots(i)
      .filter((s) => s.ymd === '2026-11-26')
      .map((s) => s.start.toISOString())
    expect(freeOfAssistant).toEqual(['2026-11-26T16:30:00.000Z', '2026-11-26T17:00:00.000Z'])
  })

  it('día sin horario: sin ventanas ni cupos', () => {
    const day = dayBreakdown(input({ propertyWindows: SALA }), '2026-11-24')
    expect(day).toEqual({ windows: [], free: [], taken: 0, missing: ['property'] })
  })
})
