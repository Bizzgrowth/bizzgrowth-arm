import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import { MONITOR_STEP_STATUSES, MONITOR_STEPS, MONITOR_TEST_RUN_STATUSES } from './enums'

/*
 * Monitor (solo admin, `monitor:view`; SIEMPRE limitado al tenant — v1 leía logs de todos).
 *   GET  /v1/monitor/process-logs     ProcessLogQuery → { items: ProcessLog[], hasMore }
 *   GET  /v1/monitor/test-runs        TestRunQuery → { items: TestRun[] }
 *   GET  /v1/monitor/tool-health      → ToolHealth
 *   POST /v1/monitor/chat             MonitorChatInput → MonitorChatResult (chat de prueba con el agente; no envía WhatsApp)
 *   POST /v1/monitor/chat/reset       MonitorChatResetInput → { reset: true }
 */

export const processLogQuerySchema = z.object({
  phone: z.string().trim().max(30).optional(),
  step: z.enum(MONITOR_STEPS).optional(),
  status: z.enum(MONITOR_STEP_STATUSES).optional(),
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  /** Página (1-indexada) de tamaño `limit`. */
  page: z.coerce.number().int().min(1).default(1),
})
export type ProcessLogQuery = z.infer<typeof processLogQuerySchema>

export const processLogSchema = z.object({
  id: uuidSchema,
  loggedAt: isoDateTimeSchema,
  phone: z.string().nullable(),
  leadId: uuidSchema.nullable(),
  whatsappMsgId: z.string().nullable(),
  step: z.string().nullable(),
  status: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  details: z.unknown().nullable(),
})
export type ProcessLog = z.infer<typeof processLogSchema>

/** Respuesta de `GET /v1/monitor/process-logs`: `hasMore` = hay otra página de tamaño `limit`. */
export const processLogPageSchema = z.object({
  items: z.array(processLogSchema),
  hasMore: z.boolean(),
})
export type ProcessLogPage = z.infer<typeof processLogPageSchema>

export const testRunQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

export const testRunSchema = z.object({
  id: uuidSchema,
  startedAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable(),
  status: z.enum(MONITOR_TEST_RUN_STATUSES).nullable(),
  triggeredBy: z.enum(['cron', 'manual']).nullable(),
  totalTests: z.number().int().nullable(),
  passedTests: z.number().int().nullable(),
  failedTests: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  results: z.unknown().nullable(),
})
export type TestRun = z.infer<typeof testRunSchema>

/** Respuesta de `GET /v1/monitor/test-runs` (las más recientes, hasta `limit`). */
export const testRunListSchema = z.object({ items: z.array(testRunSchema) })

export const toolHealthSchema = z.object({
  status: z.enum(['ok', 'degraded', 'down']),
  /** Versión de la API (solo aquí, para administradores; `/health` no la expone). */
  apiVersion: z.string().optional(),
  uptimeSeconds: z.number().nonnegative(),
  pendingCount: z.number().int().nonnegative(),
  ai: z.object({ configured: z.boolean(), reachable: z.boolean() }),
  /** Base de datos de la API. */
  db: z.object({ ok: z.boolean(), latencyMs: z.number().nonnegative().nullable() }),
  /** Cola de reintentos (`pending_messages`) del tenant por estado. */
  pendingByStatus: z.record(z.string(), z.number().int().nonnegative()),
  /** Eventos de dominio del tenant aún sin procesar (outbox) y el más antiguo. */
  outbox: z.object({
    backlog: z.number().int().nonnegative(),
    oldestAt: isoDateTimeSchema.nullable(),
    failing: z.number().int().nonnegative(),
  }),
  /** Canales de WhatsApp del tenant por estado. */
  whatsappChannels: z.object({
    total: z.number().int().nonnegative(),
    byStatus: z.record(z.string(), z.number().int().nonnegative()),
  }),
  tools: z.array(
    z.object({
      tool: z.string(),
      totalCalls: z.number().int().nonnegative(),
      successCount: z.number().int().nonnegative(),
      errorCount: z.number().int().nonnegative(),
      avgDurationMs: z.number().nonnegative().nullable(),
      lastError: z.string().nullable(),
      lastCalledAt: isoDateTimeSchema.nullable(),
    }),
  ),
})
export type ToolHealth = z.infer<typeof toolHealthSchema>

/** Teléfonos de prueba permitidos (no son números reales). */
export const MONITOR_TEST_PHONES = [
  '+test_dashboard',
  '+test_session_1',
  '+test_session_2',
  '+test_session_3',
] as const
export type MonitorTestPhone = (typeof MONITOR_TEST_PHONES)[number]

export const monitorChatInputSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  phone: z.enum(MONITOR_TEST_PHONES).default('+test_dashboard'),
  contactName: z.string().trim().max(120).optional(),
})
export type MonitorChatInput = z.infer<typeof monitorChatInputSchema>

export const monitorChatResultSchema = z.object({
  response: z.string(),
  media: z.array(
    z.object({
      url: z.string(),
      caption: z.string().nullable(),
      mediaType: z.enum(['image', 'video', 'document']),
    }),
  ),
  leadId: uuidSchema.nullable(),
  toolsUsed: z.array(z.string()),
  toolsOk: z.number().int().nonnegative(),
  toolsFail: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  historyCount: z.number().int().nonnegative(),
  botPaused: z.boolean(),
})
export type MonitorChatResult = z.infer<typeof monitorChatResultSchema>

export const monitorChatResetSchema = z.object({ phone: z.enum(MONITOR_TEST_PHONES) })
export type MonitorChatResetInput = z.infer<typeof monitorChatResetSchema>

export const monitorChatResetResultSchema = z.object({ reset: z.literal(true) })
