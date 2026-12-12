import { remindersNodeSchema } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  planFinal,
  planFirst,
  reminderDecision,
  reminderSchedule,
} from '../../../../src/modules/messaging/appointments/reminder-plan'

/*
 * cuándo sale cada recordatorio con la franja de la Ley 2300 (lun–vie 7–19, sáb 8–15,
 * nunca domingos ni festivos) y las horas del nodo. Aquí con los dos encendidos (primero 24 h
 * antes con SÍ/NO, final 2 h antes, margen de 8 h: los valores de la prueba); los valores por defecto
 * (solo el final, 1 h antes) y la matriz de casos están en `reminder-matrix.test.ts`.
 * Noviembre de 2026: el lunes 16 fue festivo; el 29 es domingo.
 */

const opts = { timeZone: 'America/Bogota', country: 'CO' }
const d = (iso: string) => new Date(iso)
const iso = (x: Date | null | undefined) => x?.toISOString() ?? null
const BOOKED = d('2026-11-01T10:00:00-05:00')
const NODE = remindersNodeSchema.parse({ first_reminder: true, final_reminder_hours: 2 })
const node = (over: Partial<typeof NODE>) => remindersNodeSchema.parse({ ...NODE, ...over })

describe('valores por defecto del nodo', () => {
  it('Solo el final, 1 h antes, con SÍ/NO; margen 8 h y 60 min para el final', () => {
    expect(remindersNodeSchema.parse({})).toMatchObject({
      first_reminder: false,
      first_reminder_hours: 24,
      ask_confirmation: true,
      final_reminder: true,
      final_reminder_hours: 1,
      min_gap_hours: 8,
      final_min_gap_minutes: 60,
      decline_cancels: false,
    })
  })

  it('el final solo admite 1, 2 o 3 horas', () => {
    expect(remindersNodeSchema.safeParse({ final_reminder_hours: 4 }).success).toBe(false)
    expect(remindersNodeSchema.safeParse({ final_reminder_hours: 0 }).success).toBe(false)
    expect(remindersNodeSchema.safeParse({ final_reminder_hours: 3 }).success).toBe(true)
  })
})

describe('según cuándo se agendó', () => {
  it('con mucha antelación: los dos recordatorios en sus horas y el SÍ/NO en el primero', () => {
    const p = reminderSchedule(d('2026-11-25T10:00:00-05:00'), BOOKED, NODE, opts)
    expect(p.first.skip).toBeNull()
    expect(iso(p.first.plan?.sendAt)).toBe(iso(d('2026-11-24T10:00:00-05:00')))
    expect(p.final.skip).toBeNull()
    expect(iso(p.final.plan?.sendAt)).toBe(iso(d('2026-11-25T08:00:00-05:00')))
    expect(p.confirmation).toBe('first')
  })

  it('caso real: agendada el domingo 5:38 para el lunes 8:00 (~26 h) → solo el final, con SÍ/NO', () => {
    const p = reminderSchedule(
      d('2026-11-30T08:00:00-05:00'),
      d('2026-11-29T05:38:00-05:00'),
      NODE,
      opts,
    )
    // El de 24 h caería el domingo 8:00, a 2 h de agendar (y además en domingo): no sale.
    expect(p.first.skip).toBe('too_close')
    expect(p.first.plan?.sendAt).toBeNull()
    // 2 h antes = 6:00, fuera de la franja: sale apenas abre (7:00).
    expect(p.final.skip).toBeNull()
    expect(iso(p.final.plan?.sendAt)).toBe(iso(d('2026-11-30T07:00:00-05:00')))
    expect(p.confirmation).toBe('final')
  })

  it('agendada 3 h antes: solo el final, 2 h antes', () => {
    const at = d('2026-11-25T10:00:00-05:00')
    const p = reminderSchedule(at, d('2026-11-25T07:00:00-05:00'), NODE, opts)
    expect(p.first.skip).toBe('too_close')
    expect(iso(p.final.plan?.sendAt)).toBe(iso(d('2026-11-25T08:00:00-05:00')))
    expect(p.confirmation).toBe('final')
  })

  it('el final nunca sale en la primera hora después de agendar (antes, 10 min)', () => {
    const at = d('2026-11-25T10:00:00-05:00')
    const p = planFinal(at, d('2026-11-25T08:20:00-05:00'), NODE, opts)
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-25T09:20:00-05:00')))
    // Agendada 40 min antes: no cabe antes de T − 30 min → agendada muy cerca (no «fuera de horario»).
    const tooClose = planFinal(at, d('2026-11-25T09:20:00-05:00'), NODE, opts)
    expect(tooClose.skip).toBe('too_close')
    expect(tooClose.plan?.sendAt).toBeNull()
  })

  it('el margen es configurable: con 2 h, la cita de mañana agendada de madrugada sí recibe el primero', () => {
    // Visita el miércoles 10:00 agendada el martes 7:00 (27 h antes): 24 h antes = martes 10:00,
    // 3 h después de agendar. Con el margen de 8 h no sale; con 2 h, sí.
    const at = d('2026-11-25T10:00:00-05:00')
    const booked = d('2026-11-24T07:00:00-05:00')
    expect(planFirst(at, booked, NODE, opts).skip).toBe('too_close')
    const p = planFirst(at, booked, node({ min_gap_hours: 2 }), opts)
    expect(p.skip).toBeNull()
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-24T10:00:00-05:00')))
  })
})

describe('horas configuradas distintas', () => {
  it('primero 48 h antes y final 3 h antes', () => {
    const n = node({ first_reminder_hours: 48, final_reminder_hours: 3 })
    const p = reminderSchedule(d('2026-11-27T16:00:00-05:00'), BOOKED, n, opts)
    expect(iso(p.first.plan?.sendAt)).toBe(iso(d('2026-11-25T16:00:00-05:00')))
    expect(iso(p.final.plan?.sendAt)).toBe(iso(d('2026-11-27T13:00:00-05:00')))
  })

  it('final 1 h antes (lo que tenían las inmobiliarias antes)', () => {
    const p = planFinal(
      d('2026-11-25T10:00:00-05:00'),
      BOOKED,
      node({ final_reminder_hours: 1 }),
      opts,
    )
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-25T09:00:00-05:00')))
  })

  it('primero encima del final (6 h y 3 h con margen 8): no sale y el SÍ/NO pasa al final', () => {
    const n = node({ first_reminder_hours: 6, final_reminder_hours: 3 })
    const p = reminderSchedule(d('2026-11-25T16:00:00-05:00'), BOOKED, n, opts)
    expect(p.first.skip).toBe('overlap')
    expect(p.final.skip).toBeNull()
    expect(p.confirmation).toBe('final')
  })

  it('apagados: sin plan; el nodo apagado apaga los dos', () => {
    const p = reminderSchedule(BOOKED, BOOKED, node({ first_reminder: false }), opts)
    expect(p.first.skip).toBe('off')
    const off = reminderSchedule(
      d('2026-11-25T10:00:00-05:00'),
      BOOKED,
      node({ enabled: false }),
      opts,
    )
    expect([off.first.skip, off.final.skip, off.confirmation]).toEqual(['off', 'off', null])
    const noAsk = reminderSchedule(
      d('2026-11-25T10:00:00-05:00'),
      BOOKED,
      node({ ask_confirmation: false }),
      opts,
    )
    expect(noAsk.confirmation).toBeNull()
  })
})

describe('franja de la Ley 2300', () => {
  it('visita del lunes 8:00 → el primero sale el sábado antes de las 15:00 (el domingo no)', () => {
    const p = planFirst(d('2026-11-30T08:00:00-05:00'), BOOKED, NODE, opts)
    const plan = p.plan
    if (!plan) throw new Error('sin plan')
    expect(iso(plan.sendAt)).toBe(iso(d('2026-11-28T14:59:00-05:00')))
    expect(reminderDecision(plan, d('2026-11-28T14:52:00-05:00'), opts)).toBe('send')
    expect(reminderDecision(plan, d('2026-11-28T14:10:00-05:00'), opts)).toBe('wait')
    expect(reminderDecision(plan, d('2026-11-29T10:00:00-05:00'), opts)).toBe('skip')
  })

  it('si el día anterior es festivo, sale el día hábil anterior en franja', () => {
    // Martes 17 a las 8:00; el lunes 16 es festivo y el domingo 15 no tiene franja.
    const p = planFirst(d('2026-11-17T08:00:00-05:00'), BOOKED, NODE, opts)
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-14T14:59:00-05:00')))
  })

  it('de noche sale antes (19:00 es el límite entre semana)', () => {
    const p = planFirst(d('2026-11-26T20:00:00-05:00'), BOOKED, NODE, opts)
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-25T18:59:00-05:00')))
  })

  it('agendada el sábado por la tarde para el lunes 8:00: el primero no cabe (outside_hours)', () => {
    const p = planFirst(d('2026-11-30T08:00:00-05:00'), d('2026-11-28T09:00:00-05:00'), NODE, opts)
    expect(p.skip).toBe('outside_hours')
  })

  it('el final de una visita en domingo o festivo no sale', () => {
    expect(planFinal(d('2026-11-29T11:00:00-05:00'), BOOKED, NODE, opts).skip).toBe('outside_hours')
    expect(planFinal(d('2026-12-08T11:00:00-05:00'), BOOKED, NODE, opts).skip).toBe('outside_hours')
  })

  it('sábado por la tarde: el final antes del cierre de las 15:00', () => {
    const p = planFinal(d('2026-11-28T16:00:00-05:00'), BOOKED, NODE, opts)
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-28T14:00:00-05:00')))
  })

  it('el final sale cerca de su hora: no antes de 10 min, ni pasado T − 30 min', () => {
    const plan = planFinal(d('2026-11-25T10:00:00-05:00'), BOOKED, NODE, opts).plan
    if (!plan) throw new Error('sin plan')
    expect(reminderDecision(plan, d('2026-11-25T07:45:00-05:00'), opts)).toBe('wait')
    expect(reminderDecision(plan, d('2026-11-25T07:52:00-05:00'), opts)).toBe('send')
    expect(reminderDecision(plan, d('2026-11-25T09:25:00-05:00'), opts)).toBe('send')
    expect(reminderDecision(plan, d('2026-11-25T09:31:00-05:00'), opts)).toBe('skip')
  })
})
