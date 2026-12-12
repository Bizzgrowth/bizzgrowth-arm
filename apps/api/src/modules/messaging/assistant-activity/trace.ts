import {
  ASSISTANT_TRACE_MAX_STEPS,
  ASSISTANT_TRACE_REASONING_MAX,
  ASSISTANT_TRACE_RETENTION_DAYS,
  ASSISTANT_TRACE_TRIGGERS,
  type AssistantStep,
  type AssistantTrace,
  type AssistantTraceOutcome,
  type AssistantTraceStep,
  type AssistantTraceTrigger,
  maskEmail,
  maskPhone,
} from '@inmobiliaria/contracts'
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import type { Tx } from '../../../db/client'
import { assistantTurnTraces, messages } from '../../../db/schema'
import { errorMessage } from '../../../integrations/http'
import { publishEvent } from '../../../realtime/hub'

/*
 * TRAZA de un turno del Empleado IA (tabla `assistant_turn_traces`, ver su esquema).
 * Se guarda al terminar el turno, con o sin respuesta, y la Bandeja la pinta plegada. Todo texto
 * pasa por `maskSensitive` (teléfonos, correos y cadenas con forma de clave), como FIELD_POLICY
 * hace con los campos. Nunca se guardan los argumentos completos de las herramientas: solo un
 * resumen con claves conocidas. Guardarla nunca hace fallar el turno.
 */

type Deps = Pick<AppDeps, 'data' | 'logger'>
type TraceRow = typeof assistantTurnTraces.$inferSelect

/** Herramienta de la IA (`apps/ai/tools/declarations.py`) → paso que muestra la Bandeja. */
const TOOL_STEP: Readonly<Record<string, AssistantStep>> = {
  buscar_propiedades: 'search_properties',
  ver_propiedad: 'search_properties',
  info_inmobiliaria: 'tenant_info',
  buscar_conocimiento: 'tenant_info',
  actualizar_lead: 'save_lead',
  crear_escalacion: 'escalate',
  pausar_conversacion: 'escalate',
  marcar_spam: 'escalate',
  consultar_disponibilidad: 'check_agenda',
  solicitar_cita: 'book_appointment',
  reprogramar_cita: 'book_appointment',
  cancelar_cita: 'update_appointment',
  confirmar_asistencia: 'update_appointment',
  consultar_historial: 'read_history',
  enviar_media: 'prepare_media',
}

/** Argumentos que sí se resumen (nada de notas libres, teléfonos ni ids). */
const SUMMARY_ARGS: Readonly<Record<string, string>> = {
  operation_type: 'operación',
  property_type: 'tipo',
  city: 'ciudad',
  zone: 'zona',
  price_max: 'hasta',
  budget_max: 'hasta',
  budget_min: 'desde',
  bedrooms_min: 'habitaciones',
  codigo: 'ref',
  scheduled_at: 'hora',
  desde: 'desde',
  hasta: 'hasta',
  texto: 'busca',
  reason: 'motivo',
  motivo: 'motivo',
  priority: 'prioridad',
  media_type: 'medio',
  respuesta: 'respuesta',
  status: 'estado',
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const PHONE_RE = /\+?\d[\d\s().-]{6,}\d/g
const SECRET_RE = /\b(?:sk|pk|key|token|AIza)[-_A-Za-z0-9]{12,}\b|\b[A-Za-z0-9_-]{32,}\b/g

/** Teléfono: con «+» y 8+ dígitos, o 10+ dígitos sin separadores de miles (no un precio). */
function looksLikePhone(m: string): boolean {
  const n = m.replace(/\D/g, '').length
  if (m.trim().startsWith('+')) return n >= 8
  return n >= 10 && !/[.,]/.test(m)
}

/** Enmascara teléfonos, correos y cadenas con forma de clave (texto interno de la traza). */
export function maskSensitive(text: string): string {
  return text
    .replace(EMAIL_RE, (m) => maskEmail(m))
    .replace(PHONE_RE, (m) => (looksLikePhone(m) ? maskPhone(m) : m))
    .replace(SECRET_RE, '•••')
}

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`

function argsSummary(args: unknown): string {
  if (!args || typeof args !== 'object') return ''
  const parts: string[] = []
  for (const [key, label] of Object.entries(SUMMARY_ARGS)) {
    const v = (args as Record<string, unknown>)[key]
    if (typeof v === 'string' && v.trim()) parts.push(`${label}: ${v.trim().slice(0, 60)}`)
    else if (typeof v === 'number' && Number.isFinite(v)) {
      parts.push(`${label}: ${v.toLocaleString('es-CO')}`)
    }
  }
  return parts.join(' · ')
}

/** `count` / `error` del resumen de la herramienta (JSON recortado por la IA). */
function resultHint(summary: unknown): string {
  if (typeof summary !== 'string') return ''
  const count = /"(?:count|total)"\s*:\s*(\d+)/.exec(summary)?.[1]
  if (count) return `${count} resultado${count === '1' ? '' : 's'}`
  return /"success"\s*:\s*false/.test(summary) ? 'no se pudo' : ''
}

/** la decisión de no responder ya es el titular y el motivo de la traza, no un paso. */
const NOT_A_STEP = new Set(['sin_respuesta'])

/** `tool_trace` de `/agent/run` → pasos de la traza (enmascarados y acotados). */
export function traceSteps(toolTrace: readonly unknown[] | undefined): AssistantTraceStep[] {
  return (toolTrace ?? []).slice(0, ASSISTANT_TRACE_MAX_STEPS).flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return []
    const t = raw as Record<string, unknown>
    const tool = typeof t.name === 'string' ? t.name.slice(0, 60) : ''
    if (!tool || NOT_A_STEP.has(tool)) return []
    const summary = [argsSummary(t.args), resultHint(t.summary)].filter(Boolean).join(' · ')
    const ms = Number(t.duration_ms)
    return [
      {
        tool,
        step: TOOL_STEP[tool] ?? null,
        ok: t.success !== false,
        ms: Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0,
        summary: clip(maskSensitive(summary), 200),
      },
    ]
  })
}

export interface TurnTraceInput {
  tenantId: string
  conversationId: string
  triggerMessageId: string | null
  outcome: AssistantTraceOutcome
  reason?: string | null
  durationMs: number
  toolTrace?: readonly unknown[]
  reasoning?: string | null
  /** Texto de la respuesta (para ligar la traza a SU mensaje). */
  replyText?: string | null
  /** `resume` = turno al devolverle el control al Empleado IA (por defecto `message`). */
  trigger?: AssistantTraceTrigger
}

/** Primer mensaje del Empleado IA posterior al del cliente (el de la respuesta, si se encuentra). */
async function replyMessageOf(tx: Tx, input: TurnTraceInput): Promise<string | null> {
  if (input.outcome !== 'replied' || !input.triggerMessageId) return null
  const after = sql`(select m.created_at from public.messages m where m.id = ${input.triggerMessageId}::uuid)`
  const rows = await tx
    .select({ id: messages.id, content: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, input.conversationId),
        eq(messages.role, 'assistant'),
        isNull(messages.senderUserId),
        gt(messages.createdAt, after),
      ),
    )
    .orderBy(asc(messages.createdAt))
    .limit(5)
  const text = input.replyText?.trim()
  return (text ? rows.find((r) => r.content.trim() === text) : undefined)?.id ?? rows[0]?.id ?? null
}

/** Contenido de la traza (enmascarado y acotado), sin guardarla: también el chat de prueba. */
export function traceContent(
  input: Pick<TurnTraceInput, 'outcome' | 'reason' | 'durationMs' | 'toolTrace' | 'reasoning'>,
): Omit<AssistantTrace, 'id' | 'createdAt'> {
  const reasoning = typeof input.reasoning === 'string' ? input.reasoning.trim() : ''
  return {
    outcome: input.outcome,
    reason: input.reason ? clip(maskSensitive(input.reason), 500) : null,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    steps: traceSteps(input.toolTrace),
    reasoning: reasoning ? clip(maskSensitive(reasoning), ASSISTANT_TRACE_REASONING_MAX) : null,
  }
}

export async function recordTurnTrace(deps: Deps, input: TurnTraceInput): Promise<void> {
  try {
    await deps.data.withSystem(async (tx) => {
      const replyMessageId = await replyMessageOf(tx, input)
      const content = traceContent(input)
      await tx.insert(assistantTurnTraces).values({
        ...content,
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        triggerMessageId: input.triggerMessageId,
        replyMessageId,
        trigger: input.trigger ?? 'message',
        // Sin su mensaje (no salió), la traza queda en el del cliente: «no respondió».
        outcome: replyMessageId ? content.outcome : 'no_reply',
      })
      // La Bandeja vuelve a pedir ESE mensaje: la traza aparece sin recargar.
      const messageId = replyMessageId ?? input.triggerMessageId
      if (messageId) {
        await publishEvent(tx, input.tenantId, 'message.updated', {
          id: messageId,
          conversationId: input.conversationId,
          change: 'trace',
        })
      }
    })
  } catch (err) {
    deps.logger.warn(
      { err: errorMessage(err), tenantId: input.tenantId },
      'traza del Empleado IA no guardada',
    )
  }
}

export function toAssistantTrace(row: TraceRow): AssistantTrace {
  return {
    id: row.id,
    outcome: row.outcome === 'replied' ? 'replied' : 'no_reply',
    trigger: (ASSISTANT_TRACE_TRIGGERS as readonly string[]).includes(row.trigger)
      ? (row.trigger as AssistantTraceTrigger)
      : 'message',
    reason: row.reason,
    durationMs: row.durationMs,
    steps: Array.isArray(row.steps) ? (row.steps as AssistantTraceStep[]) : [],
    reasoning: row.reasoning,
    createdAt: row.createdAt.toISOString(),
  }
}

/**
 * Trazas de una página de mensajes: la de la respuesta (`reply_message_id`) o, si no respondió,
 * la del mensaje del cliente que la originó. Corre con la RLS de quien mira (members).
 */
export async function tracesForMessages(
  tx: Tx,
  messageIds: readonly string[],
): Promise<Map<string, AssistantTrace>> {
  const out = new Map<string, AssistantTrace>()
  if (!messageIds.length) return out
  const ids = [...messageIds]
  const rows = await tx
    .select()
    .from(assistantTurnTraces)
    .where(
      or(
        inArray(assistantTurnTraces.replyMessageId, ids),
        and(
          eq(assistantTurnTraces.outcome, 'no_reply'),
          inArray(assistantTurnTraces.triggerMessageId, ids),
        ),
      ),
    )
    .orderBy(asc(assistantTurnTraces.createdAt))
  for (const row of rows) {
    const key = row.outcome === 'replied' ? row.replyMessageId : row.triggerMessageId
    // La más reciente gana (un mensaje del cliente puede originar dos turnos sin respuesta).
    if (key) out.set(key, toAssistantTrace(row))
  }
  return out
}

/** Mantenimiento: borra las trazas de más de 90 días. Devuelve cuántas. */
export async function purgeAssistantTraces(deps: Pick<AppDeps, 'data'>, now: Date) {
  const cutoff = new Date(now.getTime() - ASSISTANT_TRACE_RETENTION_DAYS * 86_400_000)
  const gone = await deps.data.withSystem((tx) =>
    tx
      .delete(assistantTurnTraces)
      .where(lt(assistantTurnTraces.createdAt, cutoff))
      .returning({ id: assistantTurnTraces.id }),
  )
  return gone.length
}
