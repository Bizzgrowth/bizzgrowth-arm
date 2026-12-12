import { z } from 'zod'
import { isoDateTimeSchema } from './common'

/*
 * Plan de recordatorios de UNA cita (ASISTENTE-CONFIGURABLE.md §8): lo calcula la API con el
 * nodo «Recordatorios y confirmación» publicado, la franja de la Ley 2300 y la hora en que se
 * agendó (`messaging/appointments/reminder-plan.ts`). El mismo plan lo recibe el Empleado IA al
 * agendar (para no prometer avisos que no saldrán) y lo muestra el panel en la cita.
 *   GET /v1/appointments/:id/reminders → AppointmentReminders (`appointments:read`)
 */

export const APPOINTMENT_REMINDER_STATUSES = [
  /** Saldrá en `at`. */
  'planned',
  /** Ya salió. */
  'sent',
  /** Apagado en el nodo (o el nodo entero apagado). */
  'off',
  /** Agendada muy cerca: quedaría a menos del margen después de agendar. */
  'too_close',
  /** Quedaría encima del recordatorio final. */
  'overlap',
  /** No cabe en el horario permitido (Ley 2300: noche, domingo o festivo). */
  'outside_hours',
  /** tenía momento, pero el envío se atrasó (servidor caído) y ya no tenía sentido. */
  'missed',
  /** el cliente ya respondió que NO asiste: no se le recuerda la visita. */
  'declined',
  /** el cliente eligió «Reprogramar»: el Empleado IA la reagenda; no se le recuerda esta hora. */
  'reschedule',
] as const
export type AppointmentReminderStatus = (typeof APPOINTMENT_REMINDER_STATUSES)[number]

export const appointmentReminderSchema = z.object({
  status: z.enum(APPOINTMENT_REMINDER_STATUSES),
  /** Momento previsto (o en que salió); null si no sale. */
  at: isoDateTimeSchema.nullable(),
  /** Horas antes de la visita configuradas en el nodo. */
  hoursBefore: z.number().int().positive(),
  /** Este recordatorio lleva la pregunta SÍ/NO. */
  confirmation: z.boolean(),
})
export type AppointmentReminder = z.infer<typeof appointmentReminderSchema>

export const appointmentRemindersSchema = z.object({
  /** false = la cita ya no está activa (cancelada, realizada…) o ya pasó: no hay recordatorios. */
  active: z.boolean(),
  /** Espera la aprobación del propietario: los recordatorios salen solo si la aprueba. */
  pendingApproval: z.boolean(),
  first: appointmentReminderSchema,
  final: appointmentReminderSchema,
})
export type AppointmentReminders = z.infer<typeof appointmentRemindersSchema>
