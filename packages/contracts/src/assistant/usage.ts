import { z } from 'zod'

/*
 * Consumo de la IA por inmobiliaria (ASISTENTE-CONFIGURABLE.md §12). Cada turno del
 * asistente (y del chat de prueba) deja una fila en `ai_usage_turns` (90 días) y suma en
 * `ai_usage_monthly` (por mes en la zona horaria del tenant, origen y modelo; sin dinero: el
 * costo se calcula al leer con la tabla de precios que se defina).
 *   GET /v1/assistant/usage?months=6   → AssistantUsage   (`assistant:configure`, solo admin)
 */

export const AI_USAGE_SOURCES = [
  'whatsapp',
  'instagram',
  'messenger',
  'test',
  'summarize',
  'embeddings',
  'dashboard',
  'eval',
  // audios, imágenes y documentos de los clientes (una fila por archivo procesado).
  'media',
  // copiloto del equipo por WhatsApp (una fila por pedido de una persona autorizada).
  'copilot',
  // respuesta sugerida por la IA para el asesor en la Bandeja (una fila por sugerencia).
  'suggest',
] as const
export type AiUsageSource = (typeof AI_USAGE_SOURCES)[number]

/** `ok` respuesta normal · `fallback` contingencia de la IA · `timeout` la API cortó · `error`. */
export const AI_USAGE_OUTCOMES = ['ok', 'fallback', 'timeout', 'error'] as const
export type AiUsageOutcome = (typeof AI_USAGE_OUTCOMES)[number]

export const AI_USAGE_MAX_MONTHS = 12

export const assistantUsageQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(AI_USAGE_MAX_MONTHS).default(6),
})
export type AssistantUsageQuery = z.infer<typeof assistantUsageQuerySchema>

const count = z.number().int().nonnegative()

const totalsSchema = z.object({
  turns: count,
  tokensIn: count,
  tokensOut: count,
  tokensThought: count,
  tokensCached: count,
  toolCalls: count,
  fallbacks: count,
  timeouts: count,
  deadlineHits: count,
  avgDurationMs: count,
})

export const assistantUsageMonthSchema = totalsSchema.extend({
  /** `AAAA-MM` en la zona horaria de la inmobiliaria. */
  period: z.string().regex(/^\d{4}-\d{2}$/),
  bySource: z.array(totalsSchema.extend({ source: z.enum(AI_USAGE_SOURCES) })),
  byModel: z.array(totalsSchema.extend({ model: z.string() })),
})
export type AssistantUsageMonth = z.infer<typeof assistantUsageMonthSchema>

export const assistantUsageSchema = z.object({
  timezone: z.string(),
  /** Del mes actual hacia atrás (los meses sin consumo van en cero). */
  months: z.array(assistantUsageMonthSchema),
})
export type AssistantUsage = z.infer<typeof assistantUsageSchema>
