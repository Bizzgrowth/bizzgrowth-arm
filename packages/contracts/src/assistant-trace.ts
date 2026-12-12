import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * Lo que hizo el Empleado IA en un turno, para la Bandeja (interno del CRM).
 *  - En vivo: `conversation.typing` con `actor: 'assistant'` y el `step` (realtime.ts).
 *  - Al terminar: la TRAZA plegada bajo su respuesta («Pensó 6 s · 3 pasos ›») o, si no
 *    respondió, bajo el mensaje del cliente («Decidió no responder: …»). Llega dentro de cada
 *    mensaje (`Message.assistantTrace`) a quien ve la conversación; nunca al cliente ni a la IA.
 * Se conserva 90 días (ASSISTANT_TRACE_RETENTION_DAYS).
 */

/** Paso del Empleado IA (herramienta que usa). La web lo muestra como «buscando propiedades…». */
export const ASSISTANT_STEPS = [
  'search_properties',
  'check_agenda',
  'book_appointment',
  'update_appointment',
  'escalate',
  'read_history',
  'save_lead',
  'tenant_info',
  'prepare_media',
] as const
export type AssistantStep = (typeof ASSISTANT_STEPS)[number]

export const ASSISTANT_TRACE_OUTCOMES = ['replied', 'no_reply'] as const
export type AssistantTraceOutcome = (typeof ASSISTANT_TRACE_OUTCOMES)[number]

/**
 * qué originó el turno. `message` = escribió el cliente; `resume` = una persona le devolvió
 * el chat al Empleado IA y este atendió lo que el cliente había dejado sin respuesta.
 */
export const ASSISTANT_TRACE_TRIGGERS = ['message', 'resume'] as const
export type AssistantTraceTrigger = (typeof ASSISTANT_TRACE_TRIGGERS)[number]

/** Días que se guarda una traza (luego la borra el mantenimiento diario). */
export const ASSISTANT_TRACE_RETENTION_DAYS = 90
/** Tope del razonamiento guardado (caracteres). */
export const ASSISTANT_TRACE_REASONING_MAX = 4000
export const ASSISTANT_TRACE_MAX_STEPS = 30

export const assistantTraceStepSchema = z.object({
  /** Nombre de la herramienta de la IA (`buscar_propiedades`…). */
  tool: z.string().max(60),
  step: z.enum(ASSISTANT_STEPS).nullable(),
  ok: z.boolean(),
  ms: z.number().int().nonnegative(),
  /** Qué buscó o decidió, corto y con datos de contacto enmascarados. */
  summary: z.string().max(200),
})
export type AssistantTraceStep = z.infer<typeof assistantTraceStepSchema>

export const assistantTraceSchema = z.object({
  id: uuidSchema,
  outcome: z.enum(ASSISTANT_TRACE_OUTCOMES),
  /** qué originó el turno (ausente = escribió el cliente). */
  trigger: z.enum(ASSISTANT_TRACE_TRIGGERS).optional(),
  /** Por qué no respondió (o la decisión), en palabras de la Bandeja. */
  reason: z.string().max(500).nullable(),
  durationMs: z.number().int().nonnegative(),
  steps: z.array(assistantTraceStepSchema).max(ASSISTANT_TRACE_MAX_STEPS),
  /** Razonamiento del proveedor (si lo entrega), recortado y enmascarado. */
  reasoning: z.string().max(ASSISTANT_TRACE_REASONING_MAX).nullable(),
  createdAt: isoDateTimeSchema,
})
export type AssistantTrace = z.infer<typeof assistantTraceSchema>
