import { randomUUID } from 'node:crypto'
import type { AiReplyResult, AssistantResumeSkipReason } from '@inmobiliaria/contracts'
import { and, desc, eq, sql } from 'drizzle-orm'
import { assistantTurnTraces, conversationContext } from '../../../db/schema'
import { audit } from '../../../lib/audit'
import { AppError, errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { tryKeyLocks } from '../locks'
import { botCtx, ensureContext, logStep, setBotPaused } from '../store'
import { processReply } from './reply'
import { lastAnswerAt, planResumeTurn } from './resume-gates'
import type { PipelineDeps } from './shared'

/*
 * (c) — «Responder con IA» tras una falla. Cuando el proveedor de IA falla (clave vencida,
 * sin saldo, plazo), el mensaje del cliente queda como procesado y nadie responde. Este turno
 * manual lo vuelve a correr POR EL MISMO CAMINO del pipeline (`processReply`, con sus compuertas,
 * el filtro de salida, el consumo, la traza y los candados), con el puntero de «procesado»
 * devuelto a la última respuesta. Protección contra doble respuesta:
 *  - el candado por conversación (`wa-reply-conv:`) que ya usa `processReply`: dos clics, o el
 *    cliente escribiendo a la vez, nunca corren dos turnos; el segundo clic recibe un aviso;
 *  - el puntero solo se devuelve si el mensaje del cliente ya figuraba como procesado, y el
 *    turno junta TODO lo pendiente (si llegó algo nuevo, va en la misma respuesta).
 */

const UNAVAILABLE: Record<AssistantResumeSkipReason, string> = {
  answered: 'La conversación ya tiene respuesta: no hay nada pendiente del cliente.',
  closed: 'La conversación está cerrada.',
  paused: 'El Empleado IA está en pausa en este chat: enciéndelo para que responda.',
  bot_disabled: 'El Empleado IA está apagado en la configuración de la inmobiliaria.',
  blocked: 'El contacto está bloqueado o excluido: no se le responde.',
  escalation_open: 'Hay una escalación abierta en este chat.',
  window_closed: 'La ventana de 24 h del canal está cerrada: usa la plantilla de reapertura.',
  test_mode: 'El número está en modo prueba y este contacto no está permitido.',
  no_channel: 'La vía de este chat no está conectada.',
}

const unavailable = (message: string) => new AppError(409, 'AI_REPLY_UNAVAILABLE', message)

/** «No respondió: la IA falló (X). Se escaló a una persona.» → «X». */
function failureText(reason: string | null): string {
  const raw = (reason ?? '')
    .replace(/^No respondió:\s*/i, '')
    .replace(/\s*Se escaló a una persona\.?$/i, '')
  return raw.trim() || 'el proveedor de IA no está disponible'
}

const IA_FAILED = /la IA falló|Error interno/i

export async function respondWithAi(
  deps: PipelineDeps,
  scope: Scope,
  conversationId: string,
): Promise<AiReplyResult> {
  const tenantId = scope.auth.tenant.id
  // La IA que falla escala el chat y lo pausa (`escalation`): quien pulsa el botón decide
  // volver a intentarlo, así que esa pausa no frena el turno (las demás, sí).
  const plan = await planResumeTurn(deps, tenantId, conversationId, {
    ignorePauseReasons: ['escalation'],
  })
  if (!plan) throw errors.notFound('Conversación')
  if (plan.resume.action === 'stale') {
    throw unavailable(
      `El último mensaje del cliente tiene ${plan.resume.hours ?? 0} h: espera a que vuelva a escribir.`,
    )
  }
  if (plan.resume.action !== 'reply' || !plan.job || !plan.lastCustomer) {
    throw unavailable(UNAVAILABLE[plan.resume.reason ?? 'answered'])
  }
  const { job, lastCustomer, conv } = plan

  // Doble clic o turno en curso: se avisa (el turno que corre ya junta todo lo pendiente).
  const free = await tryKeyLocks(deps, [`wa-reply-conv:${conv.id}`])
  if (!free) throw unavailable('El Empleado IA ya está respondiendo esta conversación.')
  await free()

  const startedAt = deps.integrations.clock.now()
  const lastTrace = () =>
    deps.data.withSystem(async (tx) => {
      const [row] = await tx
        .select({
          id: assistantTurnTraces.id,
          outcome: assistantTurnTraces.outcome,
          reason: assistantTurnTraces.reason,
        })
        .from(assistantTurnTraces)
        .where(eq(assistantTurnTraces.conversationId, conv.id))
        .orderBy(desc(assistantTurnTraces.createdAt))
        .limit(1)
      return row ?? null
    })
  const before = await lastTrace()
  // Reclamo atómico: solo UNA solicitud devuelve el puntero de «procesado» (dos clics, o el
  // cliente escribiendo a la vez, no corren dos turnos: la segunda ya no encuentra nada que
  // reclamar). Solo si el mensaje del cliente ya figuraba como procesado (el caso de la falla).
  const claimed = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const answered = await lastAnswerAt(tx, conv.id)
    await ensureContext(tx, tenantId, conv.id)
    const rows = await tx
      .update(conversationContext)
      .set({ lastProcessedAt: answered, updatedAt: startedAt })
      .where(
        and(
          eq(conversationContext.conversationId, conv.id),
          sql`${conversationContext.lastProcessedAt} >= (select m.created_at from public.messages m where m.id = ${lastCustomer.id}::uuid)`,
        ),
      )
      .returning({ id: conversationContext.conversationId })
    if (rows.length === 0) return false
    // El turno no corre con el chat en pausa: se enciende (la escalación sigue abierta; si la IA
    // vuelve a fallar, el pipeline lo vuelve a pausar). Sin evento de dominio: no encola otro turno.
    if (conv.botPaused) await setBotPaused(tx, conv, false, null)
    return true
  })
  if (!claimed) throw unavailable('El Empleado IA ya está atendiendo este mensaje del cliente.')
  await scope.db.run((tx) =>
    audit(tx, scope, {
      action: 'conversation.ai_reply',
      entity: 'conversation',
      entityId: conv.id,
      diff: { triggerMessageId: lastCustomer.id },
    }),
  )

  try {
    await processReply(deps, job)
  } catch (err) {
    // Ningún error «volando»: log con referencia corta, paso en el monitor y mensaje con la ref.
    const ref = randomUUID().slice(0, 8)
    deps.logger.error(
      { err, ref, conversationId: conv.id, tenantId },
      '«Responder con IA»: el turno no terminó',
    )
    await logStep(deps, {
      tenantId,
      phone: job.phone,
      leadId: job.leadId,
      step: 'ai_failure',
      status: 'error',
      details: { kind: 'manual_turn', ref, conversationId: conv.id },
    })
    throw new AppError(502, 'AI_REPLY_FAILED', `La IA no respondió: error interno (ref. ${ref}).`)
  }

  const after = await lastTrace()
  const trace = after && after.id !== before?.id ? after : null
  // Sin traza nueva: el turno quedó programado (el cliente seguía escribiendo).
  if (!trace) return { status: 'queued', reason: null }
  if (trace.outcome === 'replied') return { status: 'replied', reason: null }
  if (IA_FAILED.test(trace.reason ?? '')) {
    throw new AppError(502, 'AI_REPLY_FAILED', `La IA no respondió: ${failureText(trace.reason)}`)
  }
  return { status: 'no_reply', reason: trace.reason }
}
