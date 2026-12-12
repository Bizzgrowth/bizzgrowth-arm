import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * citas «nuevas» para cada persona del equipo (contador de «Citas» en el menú lateral).
 *   GET  /v1/appointments/unseen   → AppointmentUnseen   (appointments:read)
 *   POST /v1/appointments/seen     AppointmentSeenInput → AppointmentSeenResult (appointments:read)
 * Una cita es NUEVA para un usuario si su último cambio relevante (creada, reprogramada o
 * cancelada) es posterior a su marca «visto hasta» y no lo hizo él mismo desde el panel. El
 * último cambio lo anota la base (trigger de `appointments`, migración 0361) con quién y por qué
 * vía; la marca es personal (`appointment_seen`, RLS por usuario). Sin marca, cuenta desde que la
 * cuenta existe. Las API keys no llegan aquí (no están en el registro público: 404).
 */

/** Qué cambió por última vez en la cita (lo que avisa el contador). */
export const APPOINTMENT_CHANGE_KINDS = ['created', 'rescheduled', 'cancelled'] as const
export type AppointmentChangeKind = (typeof APPOINTMENT_CHANGE_KINDS)[number]

/**
 * Por qué vía llegó el cambio: `staff` (un miembro del equipo en el panel), `assistant` (el
 * Empleado IA en el chat), `portal` (formularios públicos), `api` (una integración con API key),
 * `owner` (el propietario la rechazó), `client` (el cliente, fuera del chat) y `system` (tareas
 * automáticas).
 */
export const APPOINTMENT_CHANGE_SOURCES = [
  'staff',
  'assistant',
  'portal',
  'api',
  'owner',
  'client',
  'system',
] as const
export type AppointmentChangeSource = (typeof APPOINTMENT_CHANGE_SOURCES)[number]

/** Máximo de citas nuevas que se detallan (el conteo es exacto aunque haya más). */
export const APPOINTMENT_UNSEEN_LIMIT = 100

/** Último cambio anotado de una cita (también en `AppointmentItem.lastChange`). */
export const appointmentChangeSchema = z.object({
  kind: z.enum(APPOINTMENT_CHANGE_KINDS),
  source: z.enum(APPOINTMENT_CHANGE_SOURCES),
  /** Quién del equipo (solo con `staff` o `api`: el creador de la clave). */
  actor: z.object({ id: uuidSchema, fullName: z.string() }).nullable(),
  at: isoDateTimeSchema,
})
export type AppointmentChange = z.infer<typeof appointmentChangeSchema>

export const appointmentUnseenItemSchema = appointmentChangeSchema.extend({ id: uuidSchema })
export type AppointmentUnseenItem = z.infer<typeof appointmentUnseenItemSchema>

export const appointmentUnseenSchema = z.object({
  count: z.number().int().nonnegative(),
  /** Fecha del cambio más reciente entre las nuevas: lo que se manda a `seen` como `upTo`. */
  latestAt: isoDateTimeSchema.nullable(),
  items: z.array(appointmentUnseenItemSchema).max(APPOINTMENT_UNSEEN_LIMIT),
})
export type AppointmentUnseen = z.infer<typeof appointmentUnseenSchema>

export const appointmentSeenInputSchema = z.strictObject({
  /** Visto hasta este cambio (nunca más allá de ahora; la marca nunca retrocede). */
  upTo: isoDateTimeSchema,
})
export type AppointmentSeenInput = z.infer<typeof appointmentSeenInputSchema>

export const appointmentSeenResultSchema = z.object({ seenAt: isoDateTimeSchema })
export type AppointmentSeenResult = z.infer<typeof appointmentSeenResultSchema>
