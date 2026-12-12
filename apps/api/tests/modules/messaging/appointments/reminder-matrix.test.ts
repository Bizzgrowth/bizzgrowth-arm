import { remindersNodeSchema } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  planFinal,
  planFirst,
  reminderDecision,
  reminderSchedule,
} from '../../../../src/modules/messaging/appointments/reminder-plan'
import {
  appointmentReminders,
  botReminderPlan,
} from '../../../../src/modules/messaging/appointments/reminder-view'

/*
 * MATRIZ DE CASOS de los recordatorios con los valores por defecto nuevos (solo el final,
 * 1 h antes, con SÍ/NO; ASISTENTE-CONFIGURABLE.md §24). Una prueba por fila (las del job, con la
 * base, en `tests/jobs/reminder-matrix.int.test.ts`). Noviembre de 2026: lunes 23 … domingo 29;
 * el martes 8 de diciembre es festivo en Colombia.
 */

const TZ = 'America/Bogota'
const opts = { timeZone: TZ, country: 'CO' }
const d = (iso: string) => new Date(iso)
const iso = (x: Date | null | undefined) => x?.toISOString() ?? null
const NODE = remindersNodeSchema.parse({})
const node = (over: Partial<typeof NODE>) => remindersNodeSchema.parse({ ...NODE, ...over })
const appt = (scheduledAt: Date, createdAt: Date, over = {}) => ({
  status: 'scheduled',
  scheduledAt,
  createdAt,
  rescheduledAt: null,
  reminder24hSent: false,
  reminder1hSent: false,
  ...over,
})

describe('M1 · agendar a las 5:00 una visita de las 8:00 de un día hábil', () => {
  const at = d('2026-11-25T08:00:00-05:00')
  const booked = d('2026-11-25T05:00:00-05:00')

  it('el final sale a las 7:00 (1 h antes, ya en franja) y lleva el SÍ/NO; no hay primero', () => {
    const p = reminderSchedule(at, booked, NODE, opts)
    expect(p.first.skip).toBe('off')
    expect(p.final.skip).toBeNull()
    expect(iso(p.final.plan?.sendAt)).toBe(iso(d('2026-11-25T07:00:00-05:00')))
    expect(p.confirmation).toBe('final')
  })

  it('el job no se adelanta a la franja (6:52 espera) y sale a las 7:00', () => {
    const plan = planFinal(at, booked, NODE, opts).plan
    if (!plan) throw new Error('sin plan')
    expect(reminderDecision(plan, d('2026-11-25T06:52:00-05:00'), opts)).toBe('wait')
    expect(reminderDecision(plan, d('2026-11-25T07:00:00-05:00'), opts)).toBe('send')
  })

  it('el Empleado IA recibe «hoy a las 7:00 a. m.» con el SÍ/NO', () => {
    const plan = appointmentReminders(appt(at, booked), NODE, opts, booked)
    const bot = botReminderPlan(plan, booked, TZ)
    expect(bot.first.status).toBe('off')
    expect(bot.final).toEqual({
      status: 'planned',
      at: '2026-11-25T07:00:00-05:00',
      label: 'hoy a las 7:00 a. m.',
      hours_before: 1,
      asks_confirmation: true,
    })
  })
})

describe('M2 · agendar a las 7:30 una visita de las 8:00', () => {
  it('no cabe (quedaría a menos de 1 h de agendar y a menos de 30 min de la visita): too_close', () => {
    const at = d('2026-11-25T08:00:00-05:00')
    const p = reminderSchedule(at, d('2026-11-25T07:30:00-05:00'), NODE, opts)
    expect(p.final.skip).toBe('too_close')
    expect(p.final.plan?.sendAt).toBeNull()
    expect(p.confirmation).toBeNull()
    // El plan para el Empleado IA no trae ninguno: no promete nada.
    const bot = botReminderPlan(
      appointmentReminders(appt(at, d('2026-11-25T07:30:00-05:00')), NODE, opts, at),
      at,
      TZ,
    )
    expect([bot.first.status, bot.final.status]).toEqual(['off', 'too_close'])
  })

  it('la primera hora después de agendar no lleva recordatorio (6:45 → 8:00 tampoco)', () => {
    const at = d('2026-11-25T08:00:00-05:00')
    expect(planFinal(at, d('2026-11-25T06:45:00-05:00'), NODE, opts).skip).toBe('too_close')
    // 6:20 → sale a las 7:20 (40 min antes, una hora después de agendar).
    const ok = planFinal(at, d('2026-11-25T06:20:00-05:00'), NODE, opts)
    expect(iso(ok.plan?.sendAt)).toBe(iso(d('2026-11-25T07:20:00-05:00')))
  })

  it('el margen del final es editable (15 min)', () => {
    const p = planFinal(
      d('2026-11-25T08:00:00-05:00'),
      d('2026-11-25T06:50:00-05:00'),
      node({ final_min_gap_minutes: 15 }),
      opts,
    )
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-25T07:05:00-05:00')))
  })
})

describe('M3 · visitas a primera hora del sábado, domingo, festivo o antes de las 7:00', () => {
  const booked = d('2026-11-20T10:00:00-05:00')

  it('sábado 8:00: el final NO se adelanta al viernes por la noche: no sale (outside_hours)', () => {
    const p = planFinal(d('2026-11-28T08:00:00-05:00'), booked, NODE, opts)
    expect(p.skip).toBe('outside_hours')
    expect(p.plan?.sendAt).toBeNull()
  })

  it('sábado 9:00: sale a las 8:00, apenas abre la franja del sábado', () => {
    const p = planFinal(d('2026-11-28T09:00:00-05:00'), booked, NODE, opts)
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-28T08:00:00-05:00')))
  })

  it('sábado 8:30: sale a las 8:00 (30 min antes, el mínimo)', () => {
    const p = planFinal(d('2026-11-28T08:30:00-05:00'), booked, NODE, opts)
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-28T08:00:00-05:00')))
  })

  it('domingo, festivo o lunes 7:00: no sale', () => {
    expect(planFinal(d('2026-11-29T10:00:00-05:00'), booked, NODE, opts).skip).toBe('outside_hours')
    expect(planFinal(d('2026-12-08T10:00:00-05:00'), booked, NODE, opts).skip).toBe('outside_hours')
    expect(planFinal(d('2026-11-30T07:00:00-05:00'), booked, NODE, opts).skip).toBe('outside_hours')
  })

  it('con el primero encendido, la visita del sábado 8:00 sí recibe uno el viernes (dice la fecha)', () => {
    const p = planFirst(
      d('2026-11-28T08:00:00-05:00'),
      booked,
      node({ first_reminder: true }),
      opts,
    )
    expect(p.skip).toBeNull()
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-11-27T08:00:00-05:00')))
  })
})

describe('M4 · reprogramada: el plan se recalcula desde la nueva hora de agendar', () => {
  it('movida a las 7:30 para las 8:00: sin recordatorio (cuenta como agendar)', () => {
    const at = d('2026-11-25T08:00:00-05:00')
    const plan = appointmentReminders(
      appt(at, d('2026-11-20T10:00:00-05:00'), { rescheduledAt: d('2026-11-25T07:30:00-05:00') }),
      NODE,
      opts,
      d('2026-11-25T07:30:00-05:00'),
    )
    expect(plan.final.status).toBe('too_close')
  })
})

describe('M9 · zona horaria de la inmobiliaria', () => {
  it('Ciudad de México (UTC−6): visita 8:00 local → final 7:00 local; festivos de Colombia no aplican', () => {
    const mx = { timeZone: 'America/Mexico_City', country: 'MX' }
    const p = planFinal(d('2026-12-08T08:00:00-06:00'), d('2026-12-01T10:00:00-06:00'), NODE, mx)
    expect(iso(p.plan?.sendAt)).toBe(iso(d('2026-12-08T07:00:00-06:00')))
    // La misma hora UTC en Bogotá sería 9:00 → final 8:00 Bogotá, pero el 8 es festivo allí.
    expect(
      planFinal(d('2026-12-08T09:00:00-05:00'), d('2026-12-01T10:00:00-05:00'), NODE, opts).skip,
    ).toBe('outside_hours')
  })
})

describe('M10 · el job se atrasó (servidor caído)', () => {
  const at = d('2026-11-25T10:00:00-05:00')
  const plan = planFinal(at, d('2026-11-20T10:00:00-05:00'), NODE, opts).plan

  it('sale tarde solo mientras falten ≥ 30 min; después, nunca (ni después de la visita)', () => {
    if (!plan) throw new Error('sin plan')
    expect(iso(plan.sendAt)).toBe(iso(d('2026-11-25T09:00:00-05:00')))
    expect(reminderDecision(plan, d('2026-11-25T09:25:00-05:00'), opts)).toBe('send')
    expect(reminderDecision(plan, d('2026-11-25T09:31:00-05:00'), opts)).toBe('skip')
    expect(reminderDecision(plan, d('2026-11-25T09:55:00-05:00'), opts)).toBe('skip')
    expect(reminderDecision(plan, d('2026-11-25T10:30:00-05:00'), opts)).toBe('skip')
  })

  it('el panel lo muestra como «no salió a tiempo», no como enviado ni previsto', () => {
    const view = appointmentReminders(
      appt(at, d('2026-11-20T10:00:00-05:00')),
      NODE,
      opts,
      d('2026-11-25T09:40:00-05:00'),
    )
    expect(view.final).toMatchObject({ status: 'missed', at: null })
  })
})

describe('M6 · el cliente respondió NO (la visita sigue agendada)', () => {
  it('lo que no salió queda «el cliente dijo que no asiste»; lo enviado sigue enviado', () => {
    const at = d('2026-11-25T10:00:00-05:00')
    const booked = d('2026-11-20T10:00:00-05:00')
    const both = node({ first_reminder: true })
    const view = appointmentReminders(
      appt(at, booked, { reminder24hSent: true, clientConfirmation: 'declined' }),
      both,
      opts,
      d('2026-11-24T12:00:00-05:00'),
    )
    expect(view.first.status).toBe('sent')
    expect(view.final).toMatchObject({ status: 'declined', at: null })
  })

  it('Eligió «Reprogramar» → lo que no salió queda «el cliente pidió reprogramar»', () => {
    const at = d('2026-11-25T10:00:00-05:00')
    const booked = d('2026-11-20T10:00:00-05:00')
    const view = appointmentReminders(
      appt(at, booked, { reminder24hSent: true, clientConfirmation: 'reschedule_requested' }),
      node({ first_reminder: true }),
      opts,
      d('2026-11-24T12:00:00-05:00'),
    )
    expect(view.final).toMatchObject({ status: 'reschedule', at: null })
  })
})
