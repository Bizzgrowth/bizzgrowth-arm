import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * Quién atiende a cada lead y quién cambió su estado (Leads: tarjeta, lista y detalle).
 *
 * «Atendido por» sale de los mensajes SALIENTES de sus conversaciones (no del origen: un chat que
 * abrió un asesor puede terminar atendiéndolo el Empleado IA). La base lleva la cuenta en cada
 * conversación (trigger `messages → conversations`, migración 0381): respuestas del Empleado IA,
 * respuestas de personas del equipo (panel, API o desde la app del proveedor), la última y la
 * última persona con usuario. El listado suma las conversaciones del lead sin leer mensajes.
 *
 * El último cambio de estado lo anota la base en `leads` (trigger de 0381, como el de las citas
 * de la base): cuándo, por qué vía (`app.actor`) y quién (`app.user_id`). Lo anterior queda
 * sin anotar (null).
 */

/** Filtro y resumen: solo el Empleado IA, solo personas del equipo o ambos. */
export const LEAD_HANDLERS = ['ai', 'human', 'mixed'] as const
export type LeadHandler = (typeof LEAD_HANDLERS)[number]
export const leadHandlerFilterSchema = z.enum(LEAD_HANDLERS)

const personSchema = z.object({ id: uuidSchema, fullName: z.string() })

export const leadHandledBySchema = z.object({
  kind: z.enum(LEAD_HANDLERS),
  /** Respuestas del Empleado IA en todas sus conversaciones. */
  aiReplies: z.number().int().nonnegative(),
  /** Respuestas de personas del equipo (panel, API o la app del proveedor). */
  humanReplies: z.number().int().nonnegative(),
  /** Quién respondió por última vez. */
  last: z.enum(['ai', 'human']).nullable(),
  /** Última persona del equipo con usuario que respondió (null si fue desde la app del proveedor). */
  lastHuman: personSchema.nullable(),
})
export type LeadHandledBy = z.infer<typeof leadHandledBySchema>

/** Detalle: cada persona del equipo que le escribió y cuántas veces (la de la app: `user` null). */
export const leadHandlerPersonSchema = z.object({
  user: personSchema.nullable(),
  replies: z.number().int().positive(),
})
export type LeadHandlerPerson = z.infer<typeof leadHandlerPersonSchema>

/**
 * Vía del último cambio de estado: `staff` (una persona en el panel), `assistant` (el Empleado
 * IA), `api` (una integración con API key), `portal` (formularios públicos), `system` (tareas
 * automáticas y lo demás).
 */
export const LEAD_STATUS_CHANGE_SOURCES = ['staff', 'assistant', 'api', 'portal', 'system'] as const
export type LeadStatusChangeSource = (typeof LEAD_STATUS_CHANGE_SOURCES)[number]

export const leadStatusChangeSchema = z.object({
  at: isoDateTimeSchema,
  source: z.enum(LEAD_STATUS_CHANGE_SOURCES),
  /** La persona (con `staff`, o quien creó la clave con `api`). */
  actor: personSchema.nullable(),
})
export type LeadStatusChange = z.infer<typeof leadStatusChangeSchema>
