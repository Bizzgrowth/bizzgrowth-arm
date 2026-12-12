import { z } from 'zod'
import { addDays, dayOfWeek, zonedToIso } from '../../datetime'

export const NONE = '__none__'
export const DURATIONS = [30, 45, 60, 90, 120] as const

export const appointmentFormSchema = z
  .object({
    leadId: z.uuid('Selecciona el cliente (lead)'),
    propertyId: z.uuid().nullable(),
    date: z.string().min(1, 'Elige el día de la visita'),
    time: z.string().min(1, 'Elige la hora de la visita'),
    durationMinutes: z.number().int().min(15).max(480),
    assignedTo: z.uuid().nullable(),
    notes: z.string().max(5000, 'Máximo 5000 caracteres'),
    status: z.enum(['scheduled', 'confirmed']),
    skipOwnerApproval: z.boolean(),
  })
  .refine((v) => !v.date || !v.time || Date.parse(zonedToIso(v.date, v.time)) > Date.now(), {
    message: 'La visita debe ser en el futuro',
    path: ['time'],
  })
export type AppointmentFormValues = z.infer<typeof appointmentFormSchema>

export interface Conflict {
  slots: { day: string; dayOfWeek: number; start: string; end: string }[]
}

/** Próxima fecha (desde `from`, incluida) que cae en `dow`. */
export function nextDow(from: string, dow: number): string {
  let d = from
  for (let i = 0; i < 7 && dayOfWeek(d) !== dow; i++) d = addDays(d, 1)
  return d
}
