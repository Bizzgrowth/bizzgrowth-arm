import type {
  AppointmentReminder,
  AppointmentReminderStatus,
  AppointmentReminders,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../../db/client'
import { safeTimezone } from '../../appointments/rules'
import { addDaysYmd, isoInZone, localSlot } from '../../appointments/slot-time'
import { readPublishedAssistantConfig } from '../../assistant/runtime'
import type { ContactHoursOptions } from '../contact-hours'
import { tenantInfo } from '../store'
import {
  type PlannedReminder,
  type ReminderKind,
  type RemindersNode,
  reminderSchedule,
} from './reminder-plan'

/*
 * El plan de recordatorios de UNA cita tal como lo ven el panel (`GET /v1/appointments/:id/
 * reminders`) y el Empleado IA (respuesta de agendar/reprogramar en el bot-gateway): mismos datos
 * que usa el job (`reminder-plan.ts`), con lo ya enviado según las marcas de la cita.
 */

const ACTIVE = new Set(['scheduled', 'confirmed', 'pending_approval'])
const MIN = 60_000

export interface ReminderAppointment {
  status: string
  scheduledAt: Date
  createdAt: Date
  rescheduledAt: Date | null
  reminder24hSent: boolean
  reminder1hSent: boolean
  /** con un NO del cliente, lo que no salió ya no sale. */
  clientConfirmation?: string | null
}

function status(
  slot: PlannedReminder,
  sent: boolean,
  stopped: 'declined' | 'reschedule' | null,
  now: Date,
): AppointmentReminderStatus {
  if (slot.skip) return slot.skip
  if (sent) return 'sent'
  if (stopped) return stopped
  // Ya pasó su ventana sin salir (el job se atrasó): no saldrá.
  if (slot.plan && now.getTime() > slot.plan.deadline.getTime()) return 'missed'
  return 'planned'
}

function view(
  kind: ReminderKind,
  slot: PlannedReminder,
  state: { sent: boolean; stopped: 'declined' | 'reschedule' | null; now: Date },
  hoursBefore: number,
  confirmation: ReminderKind | null,
): AppointmentReminder {
  const at = slot.plan?.sendAt ?? null
  const s = status(slot, state.sent, state.stopped, state.now)
  return {
    status: s,
    at: s === 'planned' || s === 'sent' ? (at?.toISOString() ?? null) : null,
    hoursBefore,
    confirmation: confirmation === kind && slot.skip === null,
  }
}

export function appointmentReminders(
  a: ReminderAppointment,
  node: RemindersNode,
  opts: ContactHoursOptions,
  now: Date,
): AppointmentReminders {
  const plan = reminderSchedule(a.scheduledAt, a.rescheduledAt ?? a.createdAt, node, opts)
  // tras «Reprogramar» tampoco se recuerda esta hora (la cita se moverá).
  const stopped =
    a.clientConfirmation === 'declined'
      ? 'declined'
      : a.clientConfirmation === 'reschedule_requested'
        ? 'reschedule'
        : null
  return {
    active: ACTIVE.has(a.status) && a.scheduledAt.getTime() > now.getTime(),
    pendingApproval: a.status === 'pending_approval',
    first: view(
      'first',
      plan.first,
      { sent: a.reminder24hSent, stopped, now },
      node.first_reminder_hours,
      plan.confirmation,
    ),
    final: view(
      'final',
      plan.final,
      { sent: a.reminder1hSent, stopped, now },
      node.final_reminder_hours,
      plan.confirmation,
    ),
  }
}

const timeFmt = new Map<string, Intl.DateTimeFormat>()
const dayFmt = new Map<string, Intl.DateTimeFormat>()
function fmt(cache: Map<string, Intl.DateTimeFormat>, tz: string, o: Intl.DateTimeFormatOptions) {
  let f = cache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('es-CO', { timeZone: tz, ...o })
    cache.set(tz, f)
  }
  return f
}

/**
 * "hoy a las 6:00 p. m.", "mañana a las 7:00 a. m.", "el sábado 28 de noviembre antes de las
 * 3:00 p. m." (el último minuto de la franja se dice como "antes de las …"), en la zona del tenant.
 */
export function reminderWhenLabel(at: Date, now: Date, timeZone: string): string {
  const day = localSlot(at, timeZone)
  const today = localSlot(now, timeZone).ymd
  const edge = day.minute % 60 === 59
  const time = fmt(timeFmt, timeZone, { hour: 'numeric', minute: '2-digit' }).format(
    edge ? new Date(at.getTime() + MIN) : at,
  )
  const dayText =
    day.ymd === today
      ? 'hoy'
      : day.ymd === addDaysYmd(today, 1)
        ? 'mañana'
        : `el ${fmt(dayFmt, timeZone, { weekday: 'long', day: 'numeric', month: 'long' }).format(at).replace(',', '')}`
  return `${dayText} ${edge ? 'antes de las' : 'a las'} ${time}`
}

/** Plan para el Empleado IA (snake_case): estado, momento con desfase y etiqueta natural. */
export function botReminderPlan(plan: AppointmentReminders, now: Date, timeZone: string) {
  const one = (r: AppointmentReminder) => ({
    status: r.status,
    at: r.at ? isoInZone(new Date(r.at), timeZone) : null,
    label: r.at ? reminderWhenLabel(new Date(r.at), now, timeZone) : null,
    hours_before: r.hoursBefore,
    asks_confirmation: r.confirmation,
  })
  return {
    pending_approval: plan.pendingApproval,
    first: one(plan.first),
    final: one(plan.final),
  }
}
export type BotReminderPlan = ReturnType<typeof botReminderPlan>

/** Plan de una cita con el nodo PUBLICADO y la zona de la inmobiliaria (dentro de la transacción). */
export async function loadAppointmentReminders(
  tx: Tx,
  tenantId: string,
  a: ReminderAppointment,
  now: Date,
): Promise<{ plan: AppointmentReminders; timeZone: string }> {
  const node = (await readPublishedAssistantConfig(tx, tenantId)).config.nodes.reminders
  const info = await tenantInfo(tx, tenantId)
  const timeZone = safeTimezone(info?.settings.timezone)
  const opts = { timeZone, country: info?.settings.country }
  return { plan: appointmentReminders(a, node, opts, now), timeZone }
}
