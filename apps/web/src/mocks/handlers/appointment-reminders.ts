import type { AppointmentReminder, AppointmentReminders } from '@inmobiliaria/contracts'
import { type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import { appointments, notFound, okJson } from './crm-seed'

const v1 = (path: string) => `${API_BASE}/v1${path}`

/*
 * plan de recordatorios de una cita con los valores por defecto del nodo
 * (primero 24 h antes con SÍ/NO, final 2 h antes, margen de 8 h después de agendar). Simplificado:
 * la API real además ajusta a la franja de la Ley 2300 (`reminder-plan.ts`).
 */

const HOUR = 3_600_000
const ACTIVE = new Set(['scheduled', 'confirmed', 'pending_approval'])

/**
 * La que agendó el Empleado IA (la misma de `appointment-unseen.ts`) simula el caso real de * pedida ~26 h antes de la visita → sin el primero y con el SÍ/NO en el final.
 */
const bookedAt = (a: (typeof appointments)[number]) =>
  a === appointments[2] ? Date.parse(a.scheduledAt) - 26 * HOUR : Date.parse(a.createdAt)

function plan(a: (typeof appointments)[number]): AppointmentReminders {
  const at = Date.parse(a.scheduledAt)
  const first = at - 24 * HOUR
  const tooClose = bookedAt(a) + 8 * HOUR > first
  const one = (when: number, sent: boolean, confirmation: boolean, hoursBefore: number) =>
    ({
      status: sent ? 'sent' : 'planned',
      at: new Date(when).toISOString(),
      hoursBefore,
      confirmation,
    }) satisfies AppointmentReminder
  return {
    active: ACTIVE.has(a.status) && at > Date.now(),
    pendingApproval: a.status === 'pending_approval',
    first: tooClose
      ? { status: 'too_close', at: null, hoursBefore: 24, confirmation: false }
      : one(first, a.reminder24hSent, true, 24),
    final: one(at - 2 * HOUR, a.reminder1hSent, tooClose, 2),
  }
}

export const appointmentReminderHandlers: HttpHandler[] = [
  http.get(v1('/appointments/:id/reminders'), ({ params }) => {
    const a = appointments.find((x) => x.id === params.id)
    return a ? okJson(plan(a)) : notFound('Cita')
  }),
]
