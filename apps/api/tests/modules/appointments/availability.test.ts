import { colombianHolidays } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  type AdvisorAgenda,
  allFreeSlots,
  checkSlot,
  nearestSlots,
  offerSlots,
  type SlotInput,
} from '../../../src/modules/appointments/availability'
import { isoInZone, slotLabel, zonedDate } from '../../../src/modules/appointments/slot-time'

/*
 * cupos libres = propietario ∩ asesor − citas − bloqueos − festivos, con duración, margen,
 * anticipación, horizonte y paso (función pura). Fechas de noviembre de 2026 (lunes 23 = hoy de
 * referencia; el lunes 16 fue festivo).
 */

const TZ = 'America/Bogota'
const HOUR = 3_600_000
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
    // Lunes 23 de noviembre de 2026, 9:00 en Bogotá.
    now: at('2026-11-23T09:00:00-05:00'),
    ownerWindows: [],
    propertyWindows: [],
    propertyBusy: [],
    advisors: [advisor()],
    ...over,
  }
}

describe('checkSlot', () => {
  it('anticipación mínima y horizonte', () => {
    expect(checkSlot(input(), at('2026-11-23T10:30:00-05:00'))).toEqual({
      ok: false,
      reason: 'too_soon',
    })
    expect(checkSlot(input(), at('2026-11-23T11:00:00-05:00'))).toEqual({
      ok: true,
      advisorId: 'asesor-1',
    })
    expect(checkSlot(input(), at('2026-12-09T10:00:00-05:00'))).toMatchObject({
      reason: 'beyond_horizon',
    })
  })

  it('festivos de Colombia cerrados (8 de diciembre) y abiertos si el nodo no los cierra', () => {
    const holiday = at('2026-12-08T10:00:00-05:00')
    const wide = { horizonDays: 20 }
    expect(checkSlot(input({}, wide), holiday)).toMatchObject({ reason: 'closed_day' })
    expect(checkSlot(input({}, { ...wide, closedDates: new Set() }), holiday)).toMatchObject({
      ok: true,
    })
  })

  it('la visita entera cabe en la franja (17:30 + 60 min pasa de las 18:00) y domingo cerrado', () => {
    expect(checkSlot(input(), at('2026-11-24T17:00:00-05:00'))).toMatchObject({ ok: true })
    expect(checkSlot(input(), at('2026-11-24T17:30:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
    expect(checkSlot(input(), at('2026-11-29T10:00:00-05:00'))).toMatchObject({
      reason: 'outside_availability',
    })
  })

  it('zona horaria de la inmobiliaria: la misma hora en UTC no cambia de franja', () => {
    // 15:00Z = 10:00 en Bogotá (válida); 22:00Z = 17:00 (válida); 23:30Z = 18:30 (fuera).
    expect(checkSlot(input(), at('2026-11-24T15:00:00Z'))).toMatchObject({ ok: true })
    expect(checkSlot(input(), at('2026-11-24T22:00:00Z'))).toMatchObject({ ok: true })
    expect(checkSlot(input(), at('2026-11-24T23:30:00Z'))).toMatchObject({
      reason: 'outside_availability',
    })
  })

  it('propietario ∩ asesor: las franjas del propietario SIEMPRE restringen', () => {
    const owner = [{ dayOfWeek: 2, start: '09:00', end: '12:00' }]
    expect(
      checkSlot(input({ ownerWindows: owner }), at('2026-11-24T11:00:00-05:00')),
    ).toMatchObject({ ok: true })
    expect(
      checkSlot(input({ ownerWindows: owner }), at('2026-11-24T11:30:00-05:00')),
    ).toMatchObject({ reason: 'outside_availability' })
    // El asesor solo atiende martes por la tarde: no hay intersección por la mañana.
    const pm = advisor({ windows: [{ dayOfWeek: 2, start: '14:00', end: '18:00' }] })
    expect(
      checkSlot(input({ ownerWindows: owner, advisors: [pm] }), at('2026-11-24T10:00:00-05:00')),
    ).toMatchObject({ reason: 'outside_availability' })
  })

  it('margen del asesor tras otra visita y visitas del inmueble', () => {
    const tenAm = at('2026-11-24T10:00:00-05:00').getTime()
    // Otra visita 10:00–11:00 + 15 min de margen → ocupado hasta las 11:15.
    const busy = advisor({ busy: [{ start: tenAm, end: tenAm + 75 * 60_000 }] })
    expect(checkSlot(input({ advisors: [busy] }), at('2026-11-24T11:00:00-05:00'))).toMatchObject({
      reason: 'slot_taken',
    })
    expect(checkSlot(input({ advisors: [busy] }), at('2026-11-24T11:15:00-05:00'))).toMatchObject({
      ok: true,
    })
    // El MARGEN de la nueva visita tampoco puede pisar la siguiente (9:00 + 60 + 15 > 10:00).
    expect(checkSlot(input({ advisors: [busy] }), at('2026-11-24T09:00:00-05:00'))).toMatchObject({
      reason: 'slot_taken',
    })
    const property = [{ start: tenAm, end: tenAm + HOUR }]
    expect(checkSlot(input({ propertyBusy: property }), at('2026-11-24T10:30:00-05:00'))).toEqual({
      ok: false,
      reason: 'slot_taken',
    })
  })

  it('bloqueos del asesor y reparto: el del lead si está libre, si no el de menos visitas', () => {
    const t = at('2026-11-24T10:00:00-05:00')
    const block = { start: t.getTime() - HOUR, end: t.getTime() + 3 * HOUR }
    const a1 = advisor({ id: 'a1', busy: [block] })
    const a2 = advisor({ id: 'a2', visitsByDay: new Map([['2026-11-24', 3]]) })
    const a3 = advisor({ id: 'a3', visitsByDay: new Map([['2026-11-24', 1]]) })
    expect(checkSlot(input({ advisors: [a1, a2, a3] }), t)).toEqual({ ok: true, advisorId: 'a3' })
    expect(checkSlot(input({ advisors: [a1, a2, a3], preferredAdvisorId: 'a2' }), t)).toEqual({
      ok: true,
      advisorId: 'a2',
    })
    expect(checkSlot(input({ advisors: [a1] }), t)).toMatchObject({ reason: 'slot_taken' })
  })
})

describe('cupos para ofrecer', () => {
  it('paso de 30 min, primer cupo tras la anticipación, nunca festivo ni domingo', () => {
    const slots = allFreeSlots(input())
    expect(slots[0]?.start.toISOString()).toBe(at('2026-11-23T11:00:00-05:00').toISOString())
    for (const s of slots) {
      expect(s.start.getUTCMinutes() % 30).toBe(0)
      expect(s.ymd).not.toBe('2026-12-08')
      expect(new Date(`${s.ymd}T12:00:00Z`).getUTCDay()).not.toBe(0)
    }
    expect((slots.at(-1)?.ymd ?? '') <= '2026-12-07').toBe(true)
  })

  it('repartidos en días distintos (3 por día, espaciados) y alternativas cercanas', () => {
    const offered = offerSlots(allFreeSlots(input()), 9, 3)
    expect(offered).toHaveLength(9)
    expect(new Set(offered.map((s) => s.ymd)).size).toBe(3)
    const near = nearestSlots(allFreeSlots(input()), at('2026-11-24T10:10:00-05:00'), 3)
    expect(near.map((s) => isoInZone(s.start, TZ))).toEqual([
      '2026-11-24T09:30:00-05:00',
      '2026-11-24T10:00:00-05:00',
      '2026-11-24T10:30:00-05:00',
    ])
  })

  it('ISO con el desfase de la zona y etiqueta legible; zonas con cambio de horario', () => {
    const d = zonedDate('2026-11-28', 600, TZ)
    expect(isoInZone(d, TZ)).toBe('2026-11-28T10:00:00-05:00')
    expect(slotLabel(d, TZ)).toMatch(/sábado.*28.*noviembre.*10:00/)
    // Madrid en julio (UTC+2) y en enero (UTC+1).
    expect(isoInZone(zonedDate('2026-07-01', 600, 'Europe/Madrid'), 'Europe/Madrid')).toBe(
      '2026-07-01T10:00:00+02:00',
    )
    expect(isoInZone(zonedDate('2026-01-15', 600, 'Europe/Madrid'), 'Europe/Madrid')).toBe(
      '2026-01-15T10:00:00+01:00',
    )
  })
})

/*
 * Se ofreció «lunes 30, 5:00 p. m.» y al confirmar 8 min después
 * salió «ese horario no está disponible». Causa: el horario del equipo se cambió en
 * producción de 08:00–18:00 a 09:00–16:00 (19:33) ENTRE la oferta y la confirmación; no hubo
 * diferencia de cálculo. Estas pruebas fijan que lo que se ofrece es exactamente lo que se acepta,
 * también en los bordes (fin de la franja y margen tras otra visita).
 */
describe('Lo ofrecido es lo que se agenda (bordes)', () => {
  const LAST = at('2026-11-30T17:00:00-05:00') // 17:00 + 60 min = 18:00 = cierre de la franja
  // Visita 10:00–11:00 + 15 min de margen = el asesor está ocupado hasta 11:15.
  const visit = {
    start: at('2026-11-30T10:00:00-05:00').getTime(),
    end: at('2026-11-30T11:15:00-05:00').getTime(),
  }

  it('cada media hora del día: está en la lista ofrecida ⇔ checkSlot la acepta', () => {
    const agenda = input({ advisors: [advisor({ busy: [visit] })] })
    const offered = new Set(allFreeSlots(agenda).map((s) => s.start.getTime()))
    expect(offered.size).toBeGreaterThan(0)
    for (let m = 0; m < 24 * 60; m += 30) {
      const t = zonedDate('2026-11-30', m, TZ)
      expect(checkSlot(agenda, t).ok).toBe(offered.has(t.getTime()))
    }
  })

  it('el último cupo del día termina justo al cierre de la franja: se ofrece y se agenda', () => {
    const agenda = input()
    const day = allFreeSlots(agenda).filter((s) => s.ymd === '2026-11-30')
    expect(day.at(-1)?.start.getTime()).toBe(LAST.getTime())
    expect(day.at(-1)?.end.toISOString()).toBe(at('2026-11-30T18:00:00-05:00').toISOString())
    expect(checkSlot(agenda, LAST)).toEqual({ ok: true, advisorId: 'asesor-1' })
    expect(checkSlot(agenda, at('2026-11-30T17:30:00-05:00'))).toEqual({
      ok: false,
      reason: 'outside_availability',
    })
  })

  it('tras otra visita del asesor: el primer cupo ofrecido respeta su margen y se agenda', () => {
    const agenda = input({ advisors: [advisor({ busy: [visit] })] })
    const morning = allFreeSlots(agenda).filter(
      (s) => s.ymd === '2026-11-30' && s.start < at('2026-11-30T12:00:00-05:00'),
    )
    expect(morning.map((s) => isoInZone(s.start, TZ))).toEqual([
      '2026-11-30T08:00:00-05:00',
      '2026-11-30T08:30:00-05:00',
      '2026-11-30T11:30:00-05:00',
    ])
    for (const s of morning) expect(checkSlot(agenda, s.start).ok).toBe(true)
    // 9:00 terminaría a las 10:00, pero su margen (hasta 10:15) pisa la visita.
    expect(checkSlot(agenda, at('2026-11-30T09:00:00-05:00'))).toMatchObject({
      reason: 'slot_taken',
    })
  })

  it('si el horario cambia entre la oferta y la confirmación: rechazo con alternativas nuevas', () => {
    expect(checkSlot(input(), LAST).ok).toBe(true)
    // Lo que pasó en producción: el equipo pasa a 09:00–16:00.
    const hours = [1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, start: '09:00', end: '16:00' }))
    const after = input({ advisors: [advisor({ windows: hours })] })
    expect(checkSlot(after, LAST)).toEqual({ ok: false, reason: 'outside_availability' })
    expect(nearestSlots(allFreeSlots(after), LAST, 3).map((s) => isoInZone(s.start, TZ))).toEqual([
      '2026-11-30T14:00:00-05:00',
      '2026-11-30T14:30:00-05:00',
      '2026-11-30T15:00:00-05:00',
    ])
  })
})
