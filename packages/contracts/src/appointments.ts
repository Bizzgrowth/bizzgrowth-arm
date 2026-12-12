import { z } from 'zod'
import { APPOINTMENT_CANCELLED_BY, CLIENT_CONFIRMATION_STATES } from './appointment-slots'
import { appointmentChangeSchema } from './appointment-unseen'
import {
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  optionalText,
  paginationQuerySchema,
  queryListSchema,
  sortOrderSchema,
  userRefSchema,
  uuidSchema,
} from './common'
import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  CHANNEL_TYPES,
  PROPERTY_STATUSES,
} from './enums'
import { availableSlotSchema } from './owners'

/*
 * Citas / visitas.
 *   GET   /v1/appointments                     AppointmentListQuery → Paginated<AppointmentItem>
 *   GET   /v1/appointments/calendar            AppointmentCalendarQuery → { items: AppointmentItem[] } (máx. 500)
 *   GET   /v1/appointments/owner-availability  OwnerAvailabilityQuery → OwnerAvailabilitySummary (alias de
 *         GET /v1/properties/:id/owner-availability, misma implementación; preferir esa ruta)
 *   GET   /v1/appointments/:id                 → AppointmentItem
 *   POST  /v1/appointments                     AppointmentCreateInput → 201 AppointmentCreateResult (appointments:write)
 *         Fecha pasada → 400. Deduplicación (v1): si el lead ya tiene una cita no cancelada ±24 h
 *         (misma propiedad si se indica) → 200 con esa cita y `deduplicated: true`.
 *         Si el propietario exige aprobación y la hora está fuera de su disponibilidad →
 *         409 CONFLICT con `details: { requiresApproval: true, availableSlots }`; dentro de su
 *         horario se crea `pending_approval` (salvo `skipOwnerApproval` por un admin).
 *   PATCH /v1/appointments/:id                 AppointmentUpdateInput → AppointmentItem (reprogramar, reasignar, notas)
 *   POST  /v1/appointments/:id/confirm         → AppointmentItem   (scheduled|pending_approval → confirmed)
 *   POST  /v1/appointments/:id/complete        AppointmentCompleteInput → AppointmentItem (confirmed|scheduled → completed)
 *   POST  /v1/appointments/:id/no-show         → AppointmentItem   (confirmed|scheduled y ya ocurrida → no_show)
 *   POST  /v1/appointments/:id/escalate        AppointmentEscalateInput → AppointmentItem
 *         (scheduled|confirmed|pending_approval → escalated: requiere gestión humana)
 *   POST  /v1/appointments/:id/cancel          AppointmentCancelInput → AppointmentItem
 *         (notifica a asesor y propietario por WhatsApp `cita_cancelada`; ya cancelada → 409 INVALID_STATE)
 *   POST  /v1/appointments/:id/approval        AppointmentApprovalInput → AppointmentItem
 *         (decisión del propietario registrada por el equipo: pending_approval → scheduled | cancelled)
 * Fechas siempre ISO con zona; la UI convierte desde/hacia `tenant.settings.timezone`.
 * `approvalToken` nunca se expone.
 *
 * Propiedad no disponible: si la propiedad de una cita FUTURA y abierta (scheduled,
 * confirmed, pending_approval) ya no está `active`, la cita NO se cancela sola: cada
 * `AppointmentItem` trae `property.status` y `propertyUnavailable: true` para que el asesor
 * decida con el cliente (cancelar avisándole o reprogramar). Si la propiedad vuelve a `active`,
 * el indicador vuelve a `false`.
 */

/** Estados de cita que siguen "vivos" y deben revisarse si la propiedad deja de estar activa. */
export const PROPERTY_NOTICE_APPOINTMENT_STATUSES = [
  'scheduled',
  'confirmed',
  'pending_approval',
] as const satisfies readonly AppointmentStatus[]

/**
 * ¿La cita necesita el aviso "La propiedad ya no está disponible"? Futura, abierta y con una
 * propiedad que ya no está `active`. Fuente única para la API (campo `propertyUnavailable`), el
 * aviso al asesor y el panel.
 */
export function needsPropertyUnavailableNotice(
  a: {
    status: string
    scheduledAt: string | Date
    property: { status: string } | null
  },
  now: Date = new Date(),
): boolean {
  if (!a.property || a.property.status === 'active') return false
  if (!(PROPERTY_NOTICE_APPOINTMENT_STATUSES as readonly string[]).includes(a.status)) return false
  const at = typeof a.scheduledAt === 'string' ? Date.parse(a.scheduledAt) : a.scheduledAt.getTime()
  return at > now.getTime()
}

export const appointmentStatusSchema = z.enum(APPOINTMENT_STATUSES)

export const APPOINTMENT_STATUS_LABELS: Record<(typeof APPOINTMENT_STATUSES)[number], string> = {
  scheduled: 'Agendada',
  confirmed: 'Confirmada',
  completed: 'Realizada',
  cancelled: 'Cancelada',
  no_show: 'No asistió',
  pending_approval: 'Pendiente de aprobación',
  escalated: 'Escalada',
}

export const appointmentCreateSchema = z.object({
  leadId: uuidSchema,
  propertyId: uuidSchema.nullable().optional(),
  scheduledAt: isoDateTimeSchema,
  durationMinutes: z.coerce.number().int().min(15).max(480).default(60),
  assignedTo: uuidSchema.nullable().optional(),
  notes: optionalText(5000),
  /** Crear directamente confirmada (p. ej. acordada por teléfono). */
  status: z.enum(['scheduled', 'confirmed']).default('scheduled'),
  /** Solo admin: ignora la aprobación del propietario. */
  skipOwnerApproval: z.boolean().default(false),
})
export type AppointmentCreateInput = z.infer<typeof appointmentCreateSchema>

export const appointmentUpdateSchema = z
  .object({
    propertyId: uuidSchema.nullable(),
    scheduledAt: isoDateTimeSchema,
    durationMinutes: z.coerce.number().int().min(15).max(480),
    assignedTo: uuidSchema.nullable(),
    notes: optionalText(5000),
  })
  .partial()
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type AppointmentUpdateInput = z.infer<typeof appointmentUpdateSchema>

export const appointmentCancelSchema = z.object({
  reason: optionalText(500),
  /** Avisar a asesor y propietario por WhatsApp (por defecto sí). */
  notify: z.boolean().default(true),
})
export type AppointmentCancelInput = z.infer<typeof appointmentCancelSchema>

export const appointmentCompleteSchema = z.object({
  /** Se AGREGA a las notas existentes (v1 las sobrescribía). */
  notes: optionalText(5000),
})
export type AppointmentCompleteInput = z.infer<typeof appointmentCompleteSchema>

export const appointmentEscalateSchema = z.object({
  reason: optionalText(500),
})
export type AppointmentEscalateInput = z.infer<typeof appointmentEscalateSchema>

export const ownerAvailabilityQuerySchema = z.object({ propertyId: uuidSchema })
export type OwnerAvailabilityQuery = z.infer<typeof ownerAvailabilityQuerySchema>

export const appointmentApprovalSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  notes: optionalText(1000),
})
export type AppointmentApprovalInput = z.infer<typeof appointmentApprovalSchema>

export const appointmentListQuerySchema = paginationQuerySchema.extend({
  status: queryListSchema(appointmentStatusSchema).optional(),
  assignedTo: z.union([uuidSchema, z.literal('me'), z.literal('unassigned')]).optional(),
  leadId: uuidSchema.optional(),
  propertyId: uuidSchema.optional(),
  dateFrom: isoDateTimeSchema.optional(),
  dateTo: isoDateTimeSchema.optional(),
  sort: z.enum(['scheduledAt', 'createdAt']).default('scheduledAt'),
  order: sortOrderSchema.default('asc'),
})
export type AppointmentListQuery = z.infer<typeof appointmentListQuerySchema>

export const appointmentCalendarQuerySchema = z
  .object({
    from: isoDateTimeSchema,
    to: isoDateTimeSchema,
    assignedTo: z.union([uuidSchema, z.literal('me'), z.literal('unassigned')]).optional(),
    status: queryListSchema(appointmentStatusSchema).optional(),
  })
  .refine((q) => Date.parse(q.to) > Date.parse(q.from), {
    message: '`to` debe ser posterior a `from`',
    path: ['to'],
  })
export type AppointmentCalendarQuery = z.infer<typeof appointmentCalendarQuerySchema>

export const appointmentSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  leadId: uuidSchema,
  propertyId: uuidSchema.nullable(),
  scheduledAt: isoDateTimeSchema,
  durationMinutes: z.number().int().positive(),
  status: appointmentStatusSchema,
  assignedTo: uuidSchema.nullable(),
  notes: z.string().nullable(),
  reminder24hSent: z.boolean(),
  reminder1hSent: z.boolean(),
  ownerNotifiedAt: isoDateTimeSchema.nullable(),
  /** respuesta del cliente al recordatorio de 24 h (pendiente = "Sin confirmación"). */
  clientConfirmation: z.enum(CLIENT_CONFIRMATION_STATES).optional(),
  /** veces que se reprogramó (tope del nodo Agendamiento). */
  rescheduledCount: z.number().int().min(0).optional(),
  /** quién canceló y si fue tardía (menos horas que `late_cancel_hours`). */
  cancelledBy: z.enum(APPOINTMENT_CANCELLED_BY).nullable().optional(),
  cancelledLate: z.boolean().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type Appointment = z.infer<typeof appointmentSchema>

export const appointmentItemSchema = appointmentSchema.extend({
  /**
   * `phone` null en leads de Instagram/Messenger sin teléfono. `avatarUrl`: miniatura versionada de
   * la foto del lead (null sin foto, para solo lectura y para las API keys: `contactPhotoVisible`).
   */
  lead: z.object({
    id: uuidSchema,
    name: z.string().nullable(),
    phone: z.string().nullable(),
    channel: z.enum(CHANNEL_TYPES).default('whatsapp'),
    avatarUrl: z.string().nullable().default(null),
  }),
  property: z
    .object({
      id: uuidSchema,
      title: z.string(),
      address: z.string().nullable(),
      propertyCode: z.string().nullable(),
      coverImage: z.string().nullable(),
      /** Estado actual de la propiedad. */
      status: z.enum(PROPERTY_STATUSES),
    })
    .nullable(),
  assignedUser: userRefSchema.nullable(),
  /** Cita futura y abierta cuya propiedad ya no está activa (ver arriba). */
  propertyUnavailable: z.boolean(),
  /**
   * último cambio anotado por la base: «Agendada por Empleado IA», «Reprogramada
   * por Ana»… null en las citas anteriores al registro de cambios.
   */
  lastChange: appointmentChangeSchema.nullable().optional(),
})
export type AppointmentItem = z.infer<typeof appointmentItemSchema>

/** `details` del 409 al agendar fuera del horario del propietario. */
export const appointmentConflictDetailsSchema = z.object({
  requiresApproval: z.literal(true),
  availableSlots: z.array(availableSlotSchema),
})
export type AppointmentConflictDetails = z.infer<typeof appointmentConflictDetailsSchema>

/** Respuesta de `POST /v1/appointments` (201 nueva · 200 deduplicada). */
export const appointmentCreateResultSchema = appointmentItemSchema.extend({
  deduplicated: z.boolean(),
})
export type AppointmentCreateResult = z.infer<typeof appointmentCreateResultSchema>
