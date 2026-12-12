import { remindersNodeSchema } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  appointmentReminders,
  botReminderPlan,
  reminderWhenLabel,
} from '../../../../src/modules/messaging/appointments/reminder-view'

/*
 * el plan de una cita tal como lo ven el panel y el Empleado IA (mismo cálculo del job).
 */

const TZ = 'America/Bogota'
const opts = { timeZone: TZ, country: 'CO' }
const d = (iso: string) => new Date(iso)
// Con los dos encendidos (valores por defecto); los demás están en `reminder-matrix.test.ts`.
const NODE = remindersNodeSchema.parse({ first_reminder: true, final_reminder_hours: 2 })
const appt = (over: Partial<Parameters<typeof appointmentReminders>[0]> = {}) => ({
  status: 'scheduled',
  scheduledAt: d('2026-11-30T08:00:00-05:00'),
  createdAt: d('2026-11-29T05:38:00-05:00'),
  rescheduledAt: null,
  reminder24hSent: false,
  reminder1hSent: false,
  ...over,
})

describe('etiqueta natural', () => {
  const now = d('2026-11-24T05:38:00-05:00')
  it('hoy, mañana u otro día; el último minuto de la franja se dice «antes de las»', () => {
    expect(reminderWhenLabel(d('2026-11-24T18:00:00-05:00'), now, TZ)).toBe('hoy a las 6:00 p. m.')
    expect(reminderWhenLabel(d('2026-11-25T07:00:00-05:00'), now, TZ)).toBe(
      'mañana a las 7:00 a. m.',
    )
    expect(reminderWhenLabel(d('2026-11-28T14:59:00-05:00'), now, TZ)).toBe(
      'el sábado 28 de noviembre antes de las 3:00 p. m.',
    )
  })
})

describe('plan de la cita', () => {
  it('caso real (~26 h): el primero omitido por agendar muy cerca y el SÍ/NO en el final', () => {
    const now = d('2026-11-29T05:40:00-05:00')
    const plan = appointmentReminders(appt(), NODE, opts, now)
    expect(plan).toEqual({
      active: true,
      pendingApproval: false,
      first: { status: 'too_close', at: null, hoursBefore: 24, confirmation: false },
      final: {
        status: 'planned',
        at: d('2026-11-30T07:00:00-05:00').toISOString(),
        hoursBefore: 2,
        confirmation: true,
      },
    })
    expect(botReminderPlan(plan, now, TZ)).toEqual({
      pending_approval: false,
      first: {
        status: 'too_close',
        at: null,
        label: null,
        hours_before: 24,
        asks_confirmation: false,
      },
      final: {
        status: 'planned',
        at: '2026-11-30T07:00:00-05:00',
        label: 'mañana a las 7:00 a. m.',
        hours_before: 2,
        asks_confirmation: true,
      },
    })
  })

  it('lo ya enviado aparece como enviado; una cita cancelada no está activa', () => {
    const a = appt({
      scheduledAt: d('2026-11-25T10:00:00-05:00'),
      createdAt: d('2026-11-01T10:00:00-05:00'),
      reminder24hSent: true,
    })
    const now = d('2026-11-24T12:00:00-05:00')
    const plan = appointmentReminders(a, NODE, opts, now)
    expect(plan.first).toMatchObject({ status: 'sent', confirmation: true })
    expect(plan.final).toMatchObject({ status: 'planned', confirmation: false })
    expect(appointmentReminders({ ...a, status: 'cancelled' }, NODE, opts, now).active).toBe(false)
  })

  it('la reprogramación cuenta como la nueva hora de agendar', () => {
    const a = appt({
      scheduledAt: d('2026-11-25T10:00:00-05:00'),
      createdAt: d('2026-11-01T10:00:00-05:00'),
      rescheduledAt: d('2026-11-24T09:00:00-05:00'),
    })
    const plan = appointmentReminders(a, NODE, opts, d('2026-11-24T09:01:00-05:00'))
    expect(plan.first.status).toBe('too_close')
  })

  it('apagado en el nodo: ambos «off»', () => {
    const off = remindersNodeSchema.parse({ enabled: false })
    const plan = appointmentReminders(appt(), off, opts, d('2026-11-29T05:40:00-05:00'))
    expect([plan.first.status, plan.final.status]).toEqual(['off', 'off'])
  })
})
