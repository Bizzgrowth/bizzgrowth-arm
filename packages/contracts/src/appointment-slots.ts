import { z } from 'zod'
import { isoDateSchema, isoDateTimeSchema, optionalText, uuidSchema } from './common'
import { availabilitySlotRowSchema, availabilitySlotSchema } from './owners'

/*
 * AGENDA (ASISTENTE-CONFIGURABLE.md §7) y AVISOS DE CITAS (§8).
 *
 * Cupos libres = franjas del propietario (si tiene, SIEMPRE restringen) ∩ franjas del asesor (sin
 * franjas propias → horario del equipo) − citas activas del asesor (con margen) − citas activas
 * del inmueble − bloqueos del asesor − festivos de Colombia (si el nodo Horario los cierra) −
 * [ahora, ahora + anticipación mínima), hasta el horizonte. Duración, margen, anticipación,
 * horizonte y cupos a ofrecer salen del nodo «Agendamiento» publicado; el paso es fijo (30 min).
 * La base impide dos citas en el mismo cupo (restricciones EXCLUDE por asesor y por inmueble):
 * dos solicitudes simultáneas → la segunda recibe 409 SLOT_TAKEN con alternativas.
 *
 *   GET  /v1/appointments/free-slots        FreeSlotsQuery → FreeSlots (appointments:read)
 *   POST /v1/appointments/:id/reschedule    AppointmentRescheduleInput → AppointmentItem
 *        (appointments:write; mismo servicio que la herramienta `reprogramar_cita` del asistente)
 *   GET  /v1/team/:id/availability          → AdvisorAvailability (team:read)
 *   PUT  /v1/team/:id/availability          AdvisorAvailabilityInput → AdvisorAvailability (team:manage)
 *   POST /v1/team/:id/blocks                AdvisorBlockInput → 201 AdvisorBlock (team:manage)
 *   DELETE /v1/team/:id/blocks/:blockId     → { deleted } (team:manage)
 *   GET  /v1/profile/availability           → AdvisorAvailability (la propia; profile:read)
 *   PUT  /v1/profile/availability           AdvisorAvailabilityInput → AdvisorAvailability (profile:write)
 */

/** Paso entre cupos ofrecidos. */
export const SLOT_STEP_MINUTES = 30

/** Quién canceló la cita (trazabilidad y cancelación tardía). */
export const APPOINTMENT_CANCELLED_BY = ['client', 'owner', 'staff', 'system'] as const
export type AppointmentCancelledBy = (typeof APPOINTMENT_CANCELLED_BY)[number]

/**
 * Respuesta del cliente al recordatorio con confirmación ("¿Confirmas? SÍ/NO"). * `reschedule_requested` = eligió «Reprogramar» (la cita sigue agendada; la IA la reagenda).
 */
export const CLIENT_CONFIRMATION_STATES = [
  'not_requested',
  'pending',
  'confirmed',
  'declined',
  'reschedule_requested',
] as const
export type ClientConfirmation = (typeof CLIENT_CONFIRMATION_STATES)[number]

/** Por qué no se pudo usar una hora pedida (409 con alternativas). */
export const SLOT_REJECTION_REASONS = [
  'slot_taken',
  'outside_availability',
  'too_soon',
  'beyond_horizon',
  'closed_day',
] as const
export type SlotRejectionReason = (typeof SLOT_REJECTION_REASONS)[number]

/**
 * Anti-spam de los avisos que inicia la inmobiliaria sobre una cita (§8.3) [S, pregunta 6]:
 * máximo 3 por cita y 2 por cliente al día (las respuestas en la conversación no cuentan).
 */
export const MAX_CLIENT_NOTICES_PER_APPOINTMENT = 3
export const MAX_CLIENT_NOTICES_PER_DAY = 2

/** Un cupo libre: inicio y fin con el desfase de la zona de la inmobiliaria + texto legible. */
export const freeSlotSchema = z.object({
  start: isoDateTimeSchema,
  end: isoDateTimeSchema,
  /** "sábado, 28 de noviembre, 10:00 a. m." en la zona de la inmobiliaria. */
  label: z.string(),
})
export type FreeSlot = z.infer<typeof freeSlotSchema>

export const freeSlotsQuerySchema = z.object({
  propertyId: uuidSchema.optional(),
  /** Asesor del lead (se prefiere si está libre). */
  leadId: uuidSchema.optional(),
  /** Asesor fijo (si no, el contacto de visitas del inmueble o cualquier asesor libre). */
  assignedTo: uuidSchema.optional(),
  /** Primer día (zona de la inmobiliaria); por defecto hoy. */
  dateFrom: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(30).default(9),
})
export type FreeSlotsQuery = z.infer<typeof freeSlotsQuerySchema>

export const freeSlotsSchema = z.object({
  timezone: z.string(),
  durationMinutes: z.number().int().positive(),
  bufferMinutes: z.number().int().min(0),
  /** El propietario del inmueble aprueba cada visita (la cita queda pendiente de aprobación). */
  requiresApproval: z.boolean(),
  slots: z.array(freeSlotSchema),
})
export type FreeSlots = z.infer<typeof freeSlotsSchema>

/** `details` del 409 SLOT_TAKEN / SLOT_UNAVAILABLE (panel). */
export const slotConflictDetailsSchema = z.object({
  reason: z.enum(SLOT_REJECTION_REASONS),
  alternatives: z.array(freeSlotSchema),
})
export type SlotConflictDetails = z.infer<typeof slotConflictDetailsSchema>

export const appointmentRescheduleSchema = z.object({
  scheduledAt: isoDateTimeSchema,
  reason: optionalText(500),
})
export type AppointmentRescheduleInput = z.infer<typeof appointmentRescheduleSchema>

// --- Franjas y bloqueos del asesor --------------------------------------------------------------

export const advisorBlockSchema = z.object({
  id: uuidSchema,
  startsAt: isoDateTimeSchema,
  endsAt: isoDateTimeSchema,
  note: z.string().nullable(),
})
export type AdvisorBlock = z.infer<typeof advisorBlockSchema>

export const advisorBlockInputSchema = z
  .object({
    startsAt: isoDateTimeSchema,
    endsAt: isoDateTimeSchema,
    note: optionalText(300),
  })
  .refine((b) => Date.parse(b.endsAt) > Date.parse(b.startsAt), {
    message: 'El fin debe ser posterior al inicio',
    path: ['endsAt'],
  })
  .refine((b) => Date.parse(b.endsAt) - Date.parse(b.startsAt) <= 90 * 86_400_000, {
    message: 'Un bloqueo dura como máximo 90 días',
    path: ['endsAt'],
  })
export type AdvisorBlockInput = z.infer<typeof advisorBlockInputSchema>

export const advisorAvailabilitySchema = z.object({
  userId: uuidSchema,
  /** Franjas semanales del asesor; vacío = usa el horario del equipo (Configuración › General). */
  slots: z.array(availabilitySlotRowSchema),
  usesTeamHours: z.boolean(),
  /** Bloqueos vigentes o futuros (vacaciones, reuniones). */
  blocks: z.array(advisorBlockSchema),
})
export type AdvisorAvailability = z.infer<typeof advisorAvailabilitySchema>

export const advisorAvailabilityInputSchema = z
  .object({
    slots: z.array(availabilitySlotSchema).max(42, 'Máximo 42 franjas'),
    /** false = conserva las franjas pero desactivadas (usa el horario del equipo). */
    active: z.boolean().default(true),
  })
  .refine(
    ({ slots }) => {
      const sorted = [...slots].sort(
        (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
      )
      return sorted.every((cur, i) => {
        const prev = sorted[i - 1]
        return !prev || prev.dayOfWeek !== cur.dayOfWeek || cur.startTime >= prev.endTime
      })
    },
    { message: 'Hay franjas que se cruzan el mismo día', path: ['slots'] },
  )
export type AdvisorAvailabilityInput = z.infer<typeof advisorAvailabilityInputSchema>
