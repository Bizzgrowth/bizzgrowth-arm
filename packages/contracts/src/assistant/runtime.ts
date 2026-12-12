import { z } from 'zod'
import { ASSISTANT_SCHEMA_VERSION } from './config'
import {
  API_ONLY_RULE_FIELDS,
  ASSISTANT_NODE_SCHEMAS,
  hoursNodeSchema,
  rulesNodeSchema,
} from './node-schemas'

/*
 * Bloque `assistant` que la API envía a la IA en cada turno (`AgentRunIn.assistant`,
 * ASISTENTE-CONFIGURABLE.md §5.4). Lo arma `compileRuntime` (paquete B) desde la versión
 * publicada (o el borrador en modo prueba) y los datos de la empresa. snake_case (Python).
 * `assistantRuntimeJsonSchema()` es la fuente de la prueba de paridad con Pydantic (paquete C).
 */

/** Herramientas del agente que la configuración puede habilitar. */
export const ASSISTANT_TOOLS = [
  'buscar_propiedades',
  'enviar_media',
  'actualizar_lead',
  'consultar_historial',
  'crear_escalacion',
  'consultar_disponibilidad',
  'solicitar_cita',
  'reprogramar_cita',
  'cancelar_cita',
  'confirmar_asistencia',
  // «Empleado IA»: ficha de una propiedad e información pública (lectura) y pausa propia.
  'ver_propiedad',
  'info_inmobiliaria',
  'pausar_conversacion',
  // el turno no necesita respuesta (sin pausar ni escalar; la API no envía nada).
  'sin_respuesta',
  // spam de contenido (la API lo valida: nunca a quien habla de inmuebles).
  'marcar_spam',
  // búsqueda HÍBRIDA en los documentos de Conocimiento cuando la IA la necesita.
  'buscar_conocimiento',
] as const
export type AssistantTool = (typeof ASSISTANT_TOOLS)[number]

/**
 * Creatividad 1–5 → temperatura: propuesta 0,6–1,0, nunca 0 (la guía de Gemini 3 recomienda
 * 1,0); se valida el rango para el modelo vigente.
 */
export const CREATIVITY_TEMPERATURE: Readonly<Record<1 | 2 | 3 | 4 | 5, number>> = {
  1: 0.6,
  2: 0.7,
  3: 0.8,
  4: 0.9,
  5: 1.0,
}

export const ASSISTANT_RUNTIME_MODES = ['published', 'draft', 'version', 'default'] as const

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** Horario: nodo + datos de la empresa calculados por la API (Python no duplica festivos). */
const runtimeHoursSchema = hoursNodeSchema.extend({
  team_hours: z.object({
    start: hhmm,
    end: hhmm,
    days: z.array(z.number().int().min(0).max(6)).max(7),
    timezone: z.string().min(1),
  }),
  /** Próximos 14 días cerrados (festivos y días no laborales), AAAA-MM-DD. */
  closed_dates: z.array(isoDate).max(14),
  open_now: z.boolean(),
})

export const assistantRuntimeSchema = z.object({
  schema_version: z.literal(ASSISTANT_SCHEMA_VERSION),
  version: z.object({
    /** Nulo en modo `draft` o `default` (sin versión publicada). */
    id: z.uuid().nullable(),
    number: z.number().int().positive().nullable(),
    mode: z.enum(ASSISTANT_RUNTIME_MODES),
  }),
  tools: z.array(z.enum(ASSISTANT_TOOLS)),
  model: z.object({ temperature: z.number().min(0).max(2) }),
  limits: z.object({
    max_properties: z.number().int().min(1).max(5),
    rag_max_chars: z.number().int().min(0).max(4000),
    history_token_budget: z.number().int().positive(),
    /** Mensajes de la ventana literal (nodo Memoria; la IA lo acepta desde el paquete C). */
    history_max_messages: z.number().int().positive().optional(),
  }),
  nodes: z.object({
    ...ASSISTANT_NODE_SCHEMAS,
    hours: runtimeHoursSchema,
    // los umbrales del antiabuso y la espera de respuesta son de la API; la IA no los recibe.
    rules: rulesNodeSchema.omit(
      Object.fromEntries(API_ONLY_RULE_FIELDS.map((f) => [f, true])) as Record<
        (typeof API_ONLY_RULE_FIELDS)[number],
        true
      >,
    ),
  }),
  catalog: z.object({
    list_url: z.url(),
    /** Con el marcador `{id}`. */
    property_url: z.string().includes('{id}'),
  }),
})
export type AssistantRuntime = z.output<typeof assistantRuntimeSchema>

/** JSON Schema (salida) del bloque, para la prueba de paridad con Pydantic. */
export function assistantRuntimeJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(assistantRuntimeSchema, { io: 'output' }) as Record<string, unknown>
}
