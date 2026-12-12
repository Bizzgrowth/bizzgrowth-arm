import { eq } from 'drizzle-orm'
import { conversationContext } from '../../../db/schema'
import type { AgentRunResult } from '../../../integrations/ai/client'
import { JOB_NAMES } from '../../../integrations/runtime'
import { classifyAiFailure } from '../../ai-alerts/classify'
import { reportAiFailure, reportAiRecovery } from '../../ai-alerts/incidents'
import { recordAiUsage } from '../../ai-usage/record'
import {
  type AgentTurnOutcome,
  runAgentTurn,
  type TurnAssistant,
  toolNames,
  usageOutcome,
} from '../../assistant/agent-request'
import { filterAgentReply } from '../../assistant/reply-filter'
import { type ResolvedChannel, resolveChannel } from '../../whatsapp/channels'
import { traceManipulation } from '../abuse/manipulation'
import { type AssistantActivity, startAssistantActivity } from '../assistant-activity/activity'
import { recordTurnTrace } from '../assistant-activity/trace'
import { createEscalationDedup } from '../escalations'
import { tryKeyLocks } from '../locks'
import type { TurnMemory } from '../memory'
import { privacyNoticeDue, sendPrivacyNotice } from '../privacy-notice'
import { botCtx, logStep } from '../store'
import { deliverText } from './delivery'
import { NO_REPLY_SKIP, resetNoReplyStreak, settleNoReply } from './no-reply'
import { ensurePromisedEscalation } from './promised-escalation'
import { finishTurn, sendReplyParts } from './reply-send'
import { customerHasLastWord } from './resume-gates'
import { createdAtOf, type PipelineDeps, type ReplyJob, replyKey } from './shared'
import { SUPERSEDED_REASON, supersededTurn } from './superseded'
import { buildTurnRequest, loadReplyState, type Turn } from './turn'
import { replyWindow, windowDelayMs, windowSignals } from './wait'

/** nota de la traza de un turno que corrió el vigilante porque el anterior se perdió. */
export const RETRY_NOTE = 'Reintento automático: el turno de este mensaje no había terminado.'

// Trabajo 2 (`whatsapp-reply`, debounce): lock por contacto → turno de la IA (con la versión
// publicada del asistente y su plazo) → falla de la IA (nada al cliente, escalación y aviso al
// equipo) → filtro de salida → envío → consumo
// (ver la cabecera de index.ts).

/** Trabajo 2: responde a los mensajes acumulados de una conversación. */
export async function processReply(deps: PipelineDeps, job: ReplyJob): Promise<void> {
  const key = replyKey(job.tenantId, job.phone, job.channelType)
  // también por conversación: el turno al devolver el control y el de un mensaje entrante
  // pueden llegar con claves distintas del mismo cliente (teléfono o LID) y nunca corren a la vez.
  const unlock = await tryKeyLocks(deps, [`wa-reply:${key}`, `wa-reply-conv:${job.conversationId}`])
  if (!unlock) {
    // Otra respuesta en curso para este cliente: se reintenta en unos segundos.
    await deps.integrations.queue.send(
      JOB_NAMES.reply,
      { ...job },
      { startAfterSeconds: deps.env.JOB_REPLY_LOCK_RETRY_SECONDS, singletonKey: key },
    )
    return
  }
  try {
    await replyLocked(deps, job)
  } finally {
    await unlock()
  }
}

async function replyLocked(deps: PipelineDeps, job: ReplyJob): Promise<void> {
  const { tenantId } = job
  const now = deps.integrations.clock.now()
  const state = await loadReplyState(deps, job)
  if (!state || state.pending.length === 0 || !state.info) return
  const { conv, lead, ctx, info, pending } = state
  const lastPending = pending[pending.length - 1]
  const firstPending = pending[0]
  if (!lastPending || !firstPending) return

  // ventana antes de responder (mínimo de silencio, máximo si el cliente sigue escribiendo,
  // tope desde el primer pendiente y adjuntos aún en proceso): si no cerró, se reprograma.
  const window = await replyWindow(deps, tenantId)
  const key = replyKey(tenantId, job.phone, job.channelType)
  const signals = await windowSignals(deps, {
    tenantId,
    conversationId: conv.id,
    senderKey: key,
    capSeconds: window.capSeconds,
  })
  const wait = windowDelayMs({
    now,
    firstAt: firstPending.createdAt,
    lastAt: lastPending.createdAt,
    window,
    ...signals,
  })
  if (wait > 0) {
    await deps.integrations.queue.send(
      JOB_NAMES.reply,
      { ...job },
      { startAfterSeconds: Math.max(1, Math.ceil(wait / 1000)), singletonKey: key },
    )
    return
  }

  const markProcessed = () =>
    deps.data.withTenant(botCtx(tenantId), (tx) =>
      tx
        .update(conversationContext)
        .set({ lastProcessedAt: createdAtOf(lastPending.id), updatedAt: now })
        .where(eq(conversationContext.conversationId, conv.id)),
    )
  if (conv.botPaused || !info.settings.bot_enabled || conv.status === 'closed') {
    await markProcessed()
    return
  }
  // turno al devolver el control: si mientras tanto respondió alguien del equipo, ya está.
  // igual el reintento del vigilante (si ya le contestaron, no hay nada que reintentar).
  if (job.origin && !(await customerHasLastWord(deps, tenantId, conv.id))) {
    await markProcessed()
    return
  }
  const channel = await resolveChannel(deps, tenantId, {
    channelId: job.channelId,
    channelType: job.channelType ?? 'whatsapp',
  })
  if (!channel) {
    await logStep(deps, {
      tenantId,
      phone: job.phone,
      leadId: lead.id,
      step: 'send_whatsapp',
      status: 'error',
      details: { reason: 'channel_not_connected' },
    })
    return
  }

  const turn: Turn = { job, now, conv, lead, ctx, info, pending, lastPending }
  // desde aquí hasta que sale la respuesta, el cliente ve «escribiendo…» (si no se apagó en
  // Configuración › Bandeja) y la Bandeja «Empleado IA está pensando…» con el paso. Se apaga al
  // terminar, haya respuesta o no (pausa, falla de la IA, escalación, error).
  const activity = startAssistantActivity(deps, {
    tenantId,
    conversationId: conv.id,
    customer: info.settings.inbox.assistant_typing
      ? {
          channel,
          to: job.replyTo,
          ...(lastPending.whatsappMessageId ? { messageId: lastPending.whatsappMessageId } : {}),
        }
      : null,
  })
  const started = Date.now()
  // la traza del turno (pasos, razonamiento, o por qué no respondió) queda plegada en la
  // Bandeja; nunca va al cliente ni al historial de la IA.
  const trace = (t: TurnEnd) =>
    recordTurnTrace(deps, {
      tenantId,
      conversationId: conv.id,
      triggerMessageId: lastPending.id,
      durationMs: Date.now() - started,
      outcome: t.outcome,
      // la traza del reintento automático dice que lo fue (sin cambiar el disparador).
      reason:
        job.origin === 'retry'
          ? [RETRY_NOTE, t.reason].filter(Boolean).join(' ')
          : (t.reason ?? null),
      toolTrace: t.result?.tool_trace,
      reasoning: t.result?.reasoning ?? null,
      replyText: t.result?.reply_text ?? null,
      trigger: job.origin === 'resume' ? 'resume' : 'message',
    })
  // hasta aquí se puede descartar la respuesta si el cliente vuelve a escribir (superseded.ts).
  const capAt = new Date(firstPending.createdAt.getTime() + window.capSeconds * 1000)
  try {
    const end = await runTurn(deps, turn, { channel, activity, markProcessed, capAt })
    // intento de manipulación → paso en el monitor; si insiste, pausa con nota interna.
    await traceManipulation(
      deps,
      { tenantId, conv, lead: turn.lead, phone: job.phone, now: turn.now },
      end.result?.security,
    )
    // los «sin respuesta» se cuentan SEGUIDOS; cualquier otro final reinicia la cuenta.
    if (end.result?.skipped_reason !== NO_REPLY_SKIP) await resetNoReplyStreak(deps, tenantId, conv)
    await trace(end)
  } catch (err) {
    await trace({ outcome: 'no_reply', reason: 'Error interno: el turno no terminó.' })
    throw err
  } finally {
    void activity.end()
  }
}

/** Cómo terminó el turno (para su traza). */
interface TurnEnd {
  outcome: 'replied' | 'no_reply'
  reason?: string
  result?: AgentRunResult | null
}

interface TurnRun {
  channel: ResolvedChannel
  activity: AssistantActivity
  markProcessed: () => Promise<unknown>
  /** tope de la ventana (desde el primer pendiente) para descartar y contestar todo junto. */
  capAt: Date
}

async function runTurn(deps: PipelineDeps, turn: Turn, run: TurnRun): Promise<TurnEnd> {
  const { channel, activity, markProcessed } = run
  const { job, now, conv, lead, info } = turn
  const { tenantId } = job
  const built = await buildTurnRequest(deps, turn)
  const { request, assistant, memory, inboundText, shownMap, lastSearch, catalogBase } = built
  // la primera vez, aviso de privacidad (quién trata los datos, IA, derechos) y evidencia.
  // la IA sabe que ya salió (no lo repite ni vuelve a saludar como si fuera nuevo).
  // el aviso se envía solo si la IA responde (si falla, al cliente no le llega nada).
  const noticeDue = await privacyNoticeDue(deps, turn)
  request.conversation.privacy_notice_sent = noticeDue
  const outcome = await runAgentTurn(deps, request, { ...built.tokenScope, mode: 'live' })
  const { failure } = outcome
  let result = outcome.result
  await logStep(deps, {
    tenantId,
    phone: job.phone,
    leadId: lead.id,
    step: 'agent_done',
    status: failure ? 'error' : 'ok',
    durationMs: outcome.durationMs,
    details: failure
      ? { error: failure, timeout: outcome.timedOut, version: assistant.version }
      : {
          fallback: result?.fallback ?? false,
          actions: result?.actions_performed ?? [],
          media: result?.media.length ?? 0,
          version: assistant.version,
          rag: built.rag ? { chunks: built.rag.chunks.length } : null,
        },
  })
  await recordUsage(deps, turn, assistant, outcome)

  // el cliente escribió otra vez mientras la IA pensaba → nada sale (ni el aviso de
  // privacidad) y el turno siguiente contesta todo junto. Sin marcar procesado: lo pendiente sigue.
  if (
    !failure &&
    (await supersededTurn(deps, {
      tenantId,
      conversationId: conv.id,
      lastPendingId: turn.lastPending.id,
      now: deps.integrations.clock.now(),
      capAt: run.capAt,
      result,
    }))
  ) {
    await deps.integrations.queue.send(
      JOB_NAMES.reply,
      { ...job },
      { startAfterSeconds: 1, singletonKey: replyKey(tenantId, job.phone, job.channelType) },
    )
    return { outcome: 'no_reply', reason: SUPERSEDED_REASON, result }
  }

  if (result?.skipped_reason === 'bot_paused') {
    await markProcessed()
    return {
      outcome: 'no_reply',
      reason: 'Decidió no responder y pausó la conversación para que la atienda una persona.',
      result,
    }
  }
  // el turno no necesita respuesta (lo decidió la IA): nada al cliente, sin pausa, sin
  // escalación y sin contarlo como falla (salvo el tope de «sin respuesta» seguidos).
  if (result?.skipped_reason === NO_REPLY_SKIP) {
    const reason = await settleNoReply(deps, turn, { result, assistant, channel, markProcessed })
    return { outcome: 'no_reply', reason, result }
  }

  // (decisión del usuario): si la IA FALLA (proveedores caídos, sin saldo, plazo vencido,
  // sin configurar) al cliente NO se le envía nada. Queda la escalación interna (la conversación
  // aparece en la Bandeja), el monitor y el aviso deduplicado al equipo (`ai-alerts`).
  const aiFailure = classifyAiFailure(outcome)
  if (aiFailure) {
    await logStep(deps, {
      tenantId,
      phone: job.phone,
      leadId: lead.id,
      step: 'ai_failure',
      status: 'error',
      details: { kind: aiFailure.kind, reason: aiFailure.summary, timeout: outcome.timedOut },
    })
    await escalate(deps, turn, `La IA no pudo responder: ${aiFailure.summary}`)
    await reportAiFailure(deps, { tenantId, failure: aiFailure, at: now })
    await markProcessed()
    return {
      outcome: 'no_reply',
      reason: `No respondió: la IA falló (${aiFailure.summary}). Se escaló a una persona.`,
      result,
    }
  }

  if (noticeDue) {
    await sendPrivacyNotice(deps, channel, turn)
    activity.between()
  }

  // Filtro de salida: nada con forma de dato privado sale hacia el cliente (reply-filter.ts).
  if (result?.reply_text) {
    result = await filterReply(deps, turn, { memory, inboundText, result, assistant })
  }

  activity.writing()
  // La IA respondió pero vacío (o el filtro lo dejó vacío): mensaje configurable + escalación.
  if (!result?.reply_text.trim()) {
    const fallbackText =
      (typeof info.rawSettings.bot_fallback_message === 'string'
        ? info.rawSettings.bot_fallback_message
        : null) ?? deps.env.BOT_FALLBACK_MESSAGE
    await deliverText(deps, channel, {
      tenantId,
      leadId: lead.id,
      conversationId: conv.id,
      phone: job.phone,
      to: job.replyTo,
      text: fallbackText,
    })
    await escalate(deps, turn, 'El Empleado IA respondió vacío')
    await markProcessed()
    return {
      outcome: 'replied',
      reason: 'Respondió vacío: se envió el mensaje de contingencia y se escaló.',
      result: result ? { ...result, reply_text: fallbackText } : null,
    }
  }

  // Volvió a responder: si había una falla avisada, el equipo recibe «ya volvió a funcionar».
  await reportAiRecovery(deps, {
    tenantId,
    tenantName: info.name,
    timezone: info.settings.timezone,
    at: now,
  })

  // (P5): la respuesta le promete una persona y el turno no escaló → se crea (última red).
  await ensurePromisedEscalation(deps, turn, { result, inboundText })

  const sent = await sendReplyParts(deps, channel, {
    ...turn,
    result,
    shownMap,
    lastSearch,
    catalogBase,
    menus: built.menus,
    between: activity.between,
  })
  await finishTurn(deps, { ...turn, result, shownMap, lastSearch, ...sent })
  return { outcome: 'replied', result }
}

/** Escalación interna de prioridad alta (deduplicada) para que un humano atienda. */
function escalate(deps: PipelineDeps, turn: Turn, reasonDetail: string) {
  const { lead, conv, now } = turn
  return deps.data.withTenant(botCtx(turn.job.tenantId), (tx) =>
    createEscalationDedup(
      tx,
      turn.job.tenantId,
      {
        leadId: lead.id,
        conversationId: conv.id,
        reason: 'other',
        reasonDetail: reasonDetail.slice(0, 1000),
        priority: 'high',
        origin: 'automatic',
        reporterName: lead.name,
      },
      now,
    ),
  )
}

/** consumo del turno por inmobiliaria, canal y versión del asistente. */
function recordUsage(
  deps: PipelineDeps,
  turn: Turn,
  assistant: TurnAssistant,
  outcome: AgentTurnOutcome,
): Promise<void> {
  return recordAiUsage(deps, {
    tenantId: turn.job.tenantId,
    source: turn.job.channelType ?? 'whatsapp',
    leadId: turn.lead.id,
    conversationId: turn.conv.id,
    version: assistant.version,
    usage: outcome.result?.usage ?? null,
    tools: toolNames(outcome.result),
    durationMs: outcome.durationMs,
    outcome: usageOutcome(outcome),
    timezone: turn.info.settings.timezone,
    occurredAt: turn.now,
  })
}

/** Enmascara en la respuesta de la IA cualquier dato privado (deja la traza en el monitor). */
async function filterReply(
  deps: PipelineDeps,
  turn: Turn,
  a: { memory: TurnMemory; inboundText: string; result: AgentRunResult; assistant: TurnAssistant },
): Promise<AgentRunResult> {
  const { job, lead } = turn
  const { tenantId } = job
  const { memory, inboundText, result } = a
  const clientText = [
    ...memory.window.filter((m) => m.role === 'user').map((m) => m.content),
    inboundText,
  ].join('\n')
  const filtered = await filterAgentReply(deps, {
    tenantId,
    leadId: lead.id,
    config: a.assistant.config,
    text: result.reply_text,
    clientText,
    leadPhones: [lead.phone, job.phone],
    leadEmails: [lead.email],
  })
  if (!filtered.findings.length) {
    return filtered.text === result.reply_text ? result : { ...result, reply_text: filtered.text }
  }
  deps.logger.warn(
    { tenantId, leadId: lead.id, kinds: filtered.findings.map((f) => f.kind) },
    'respuesta de la IA filtrada antes de enviar (datos privados o frases bloqueadas)',
  )
  await logStep(deps, {
    tenantId,
    phone: job.phone,
    leadId: lead.id,
    step: 'output_filter',
    status: 'blocked',
    details: {
      reason:
        filtered.blockedSentences === filtered.findings.length ? 'never_say' : 'confidential_data',
      count: filtered.findings.length,
      findings: filtered.findings,
    },
  })
  return { ...result, reply_text: filtered.text }
}
