import { and, asc, eq, gte, inArray } from 'drizzle-orm'
import { messages } from '../../../db/schema'
import { getPublishedAssistantConfig } from '../../assistant/runtime'
import { recordTurnTrace } from '../assistant-activity/trace'
import type { PipelineDeps } from '../pipeline/shared'
import { spamGate, spamReactivate } from '../spam'
import { botCtx, type ConversationRow, logStep } from '../store'
import { budgetDetection } from './budget'
import { type AbuseDetection, type AbuseMessage, detectAbuse } from './detectors'
import { ABUSE_SIGNALS, type AbuseSettings, abuseSettingsOf } from './limits'
import { pauseForAbuse } from './pause'
import { resumeIfCooldownOver } from './resume'
import { abuseStateOf, saveAbuseState } from './state'

/*
 * Antiabuso del asistente en el pipeline de entrada (`pipeline/inbound.ts`), DESPUÉS de
 * guardar el mensaje (el CRM no pierde nada) y ANTES de programar el turno de la IA (lo que se
 * detecta no gasta tokens). Ver `limits.ts` (umbrales: los editables salen del nodo «Reglas y
 * límites» publicado), `detectors.ts` (señales), `budget.ts` (topes de costo) y `pause.ts`
 * (pausa + nota interna + escalación).
 */

export { abuseSettingsOf, DEFAULT_ABUSE_SETTINGS } from './limits'
export { pauseForAbuse } from './pause'
export { isAbusePause } from './state'

/** Umbrales EDITABLES de la versión publicada del asistente (nodo Reglas y límites; en caché). */
export async function abuseSettingsFor(
  deps: Pick<PipelineDeps, 'data'>,
  tenantId: string,
): Promise<AbuseSettings> {
  const published = await getPublishedAssistantConfig(deps.data, tenantId)
  return abuseSettingsOf(published.config.nodes.rules)
}

export interface AbuseGateInput {
  tenantId: string
  conv: ConversationRow
  lead: { id: string; name: string | null }
  /** Mensaje recién guardado (su `created_at` es la referencia de las ventanas). */
  message: { id: string; createdAt: Date }
  phone: string
  whatsappMsgId?: string
}

async function recentMessages(
  deps: PipelineDeps,
  tenantId: string,
  conversationId: string,
  from: Date,
): Promise<AbuseMessage[]> {
  const rows = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .select({
        role: messages.role,
        content: messages.content,
        createdAt: messages.createdAt,
        mediaType: messages.mediaType,
        senderUserId: messages.senderUserId,
        humanViaProvider: messages.humanViaProvider,
      })
      .from(messages)
      .where(
        and(
          eq(messages.tenantId, tenantId),
          eq(messages.conversationId, conversationId),
          inArray(messages.role, ['user', 'assistant']),
          gte(messages.createdAt, from),
        ),
      )
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .limit(ABUSE_SIGNALS.maxMessages),
  )
  return rows.map((r) => ({
    role: r.role as 'user' | 'assistant',
    content: r.content,
    createdAt: r.createdAt,
    media: Boolean(r.mediaType),
    human: Boolean(r.senderUserId) || r.humanViaProvider,
  }))
}

/**
 * Revisa la conversación (que NO está en pausa) tras guardar el mensaje. Devuelve true si la
 * pausó: entonces no se programa respuesta ni se envía nada al cliente.
 */
export async function abuseGate(deps: PipelineDeps, input: AbuseGateInput): Promise<boolean> {
  const { tenantId, conv } = input
  const now = deps.integrations.clock.now()
  const cfg = await abuseSettingsFor(deps, tenantId)
  let state = abuseStateOf(conv.context)
  if (state.active) {
    // Una persona la devolvió al asistente: borrón y cuenta nueva desde este mensaje.
    state = {
      ...state,
      active: false,
      reason: null,
      resume_at: null,
      since: input.message.createdAt.toISOString(),
      budget_since: now.toISOString(),
      strikes: [],
    }
    await deps.data.withTenant(botCtx(tenantId), (tx) => saveAbuseState(tx, conv.id, state))
  }
  const windowFrom = new Date(
    input.message.createdAt.getTime() - ABUSE_SIGNALS.windowMinutes * 60_000,
  )
  const since = state.since ? new Date(state.since) : null
  const from = since && since > windowFrom ? since : windowFrom
  const history = await recentMessages(deps, tenantId, conv.id, from)
  // spam de contenido (promociones, estafas, phishing…) antes que los demás detectores.
  if (await spamGate(deps, input, history)) return true
  const found: AbuseDetection | null =
    detectAbuse(history, input.message.createdAt, cfg) ??
    (await budgetDetection(
      deps,
      {
        tenantId,
        conversationId: conv.id,
        now,
        since: state.budget_since ? new Date(state.budget_since) : null,
      },
      cfg,
    ))
  if (!found) return false
  const result = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    pauseForAbuse(tx, {
      tenantId,
      conv: { ...conv, context: { ...(conv.context as object), abuse: state } },
      lead: input.lead,
      reason: found.reason,
      detail: found.detail,
      source: 'detector',
      now,
      cooldownMinutes: cfg.cooldownMinutes,
    }),
  )
  await logStep(deps, {
    tenantId,
    phone: input.phone,
    leadId: input.lead.id,
    whatsappMsgId: input.whatsappMsgId,
    step: 'spam_check',
    status: 'blocked',
    details: {
      reason: 'abuse',
      pause_reason: found.reason,
      kind: found.kind,
      detail: found.detail,
      evidence: found.evidence,
      escalated: result.escalated,
      resume_at: result.resumeAt?.toISOString() ?? null,
    },
  })
  // «Decidió no responder» plegado bajo el mensaje del cliente en la Bandeja.
  await recordTurnTrace(deps, {
    tenantId,
    conversationId: conv.id,
    triggerMessageId: input.message.id,
    outcome: 'no_reply',
    reason: `Antiabuso: ${result.note.replace('🛡️ Nota interna (no se envió al cliente).', '').trim()}`,
    durationMs: 0,
  })
  return true
}

/**
 * Conversación EN PAUSA por el antiabuso: si terminó el enfriamiento la reanuda (true = el
 * mensaje sigue su camino normal). Con el tope de costo aún superado, sigue en pausa sin otra
 * nota (se vuelve a mirar en el siguiente mensaje). Sin mensajes, la reanuda el barrido (`sweep.ts`).
 */
export async function abuseResume(deps: PipelineDeps, input: AbuseGateInput): Promise<boolean> {
  // en pausa por spam, se reactiva sola si escribe con interés inmobiliario claro.
  if (await spamReactivate(deps, input)) return true
  return resumeIfCooldownOver(deps, {
    tenantId: input.tenantId,
    conv: input.conv,
    leadId: input.lead.id,
    phone: input.phone,
    since: input.message.createdAt,
    via: 'message',
  })
}
