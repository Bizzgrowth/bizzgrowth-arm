import { and, count, eq } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { appointments, leads, messages } from '../../../db/schema'
import { getPublishedAssistantConfig } from '../../assistant/runtime'
import type { AbuseMessage } from '../abuse/detectors'
import { recordTurnTrace } from '../assistant-activity/trace'
import type { PipelineDeps } from '../pipeline/shared'
import { botCtx, type ConversationRow, logStep } from '../store'
import {
  classifySpam,
  INTENT_VETO,
  SPAM_THRESHOLDS,
  type SpamSettings,
  type SpamVerdict,
  spamSettingsOf,
} from './classify'
import { clearSpam, markSpam } from './mark'
import { analyzeText, intentOf } from './signals'
import { spamStateOf } from './state'

/*
 * SPAM en el pipeline de entrada (lo llama `abuse/index.ts`, después de guardar el mensaje
 * y ANTES de programar el turno: lo que se marca aquí no gasta IA).
 *  - `spamGate` (conversación SIN pausa): clasifica lo pendiente del cliente (`classify.ts`). Spam
 *    evidente → se marca y no se responde. Además: un contacto YA marcado que abre un chat nuevo
 *    sigue callado (salvo interés inmobiliario claro), y si una persona devolvió al Empleado IA un
 *    chat marcado por otro camino (interruptor, ficha del lead), se toma como «No es spam».
 *  - `spamReactivate` (conversación EN PAUSA por spam): si escribe con interés inmobiliario claro y
 *    sin señales de spam en ese mensaje, se reactiva SOLO (nota interna) y el mensaje sigue su
 *    camino normal: un cliente real mal marcado no se pierde aunque nadie revise la Bandeja.
 */

/** Estados del lead que ya muestran a un cliente real (nunca se marca solo). */
const CLIENT_STATUSES = new Set(['qualified', 'interested', 'negotiating', 'won'])

export interface SpamGateInput {
  tenantId: string
  conv: ConversationRow
  lead: { id: string; name: string | null }
  message: { id: string; createdAt: Date }
  phone: string
  whatsappMsgId?: string
}

async function settingsFor(deps: PipelineDeps, tenantId: string): Promise<SpamSettings> {
  const published = await getPublishedAssistantConfig(deps.data, tenantId)
  return spamSettingsOf(published.config.nodes.rules)
}

/** Dominio del portal propio (sus enlaces nunca suman como spam). */
export const portalHosts = (deps: Pick<PipelineDeps, 'env'>): string[] => {
  try {
    return [new URL(deps.env.PUBLIC_APP_URL).hostname]
  } catch {
    return []
  }
}

/** Número de WhatsApp fuera de Colombia (+57). Sin teléfono (Instagram/Messenger): no. */
export const isForeign = (phone: string | null | undefined) => {
  const d = (phone ?? '').replace(/\D/g, '')
  return d.length >= 8 && !d.startsWith('57')
}

/** Lo que sabe la base del contacto: marca, «No es spam», estado y citas. */
export async function leadSpamInfo(tx: Tx, tenantId: string, leadId: string) {
  const [lead] = await tx
    .select({
      spamAt: leads.spamAt,
      spamClearedAt: leads.spamClearedAt,
      status: leads.status,
      phone: leads.phone,
    })
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId)))
  const [appts] = await tx
    .select({ n: count() })
    .from(appointments)
    .where(and(eq(appointments.leadId, leadId), eq(appointments.tenantId, tenantId)))
  return {
    spamAt: lead?.spamAt ?? null,
    spamClearedAt: lead?.spamClearedAt ?? null,
    phone: lead?.phone ?? null,
    knownClient: (appts?.n ?? 0) > 0 || CLIENT_STATUSES.has(lead?.status ?? ''),
  }
}

/** Mensajes del cliente aún sin respuesta (desde la última respuesta del Empleado IA o persona). */
export function pendingTexts(history: AbuseMessage[]): string[] {
  const lastOurs = history.findLastIndex((m) => m.role === 'assistant')
  return history
    .slice(lastOurs + 1)
    .filter((m) => m.role === 'user' && m.content.trim())
    .map((m) => m.content)
}

async function trace(deps: PipelineDeps, input: SpamGateInput, details: Record<string, unknown>) {
  await logStep(deps, {
    tenantId: input.tenantId,
    phone: input.phone,
    leadId: input.lead.id,
    whatsappMsgId: input.whatsappMsgId,
    step: 'spam_check',
    status: 'blocked',
    details: { reason: 'spam', ...details },
  })
}

/** Conversación SIN pausa. true = la marcó (no se programa respuesta). */
export async function spamGate(
  deps: PipelineDeps,
  input: SpamGateInput,
  history: AbuseMessage[],
): Promise<boolean> {
  const { tenantId, conv } = input
  const now = deps.integrations.clock.now()
  const ctx = botCtx(tenantId)
  const info = await deps.data.withTenant(ctx, (tx) => leadSpamInfo(tx, tenantId, input.lead.id))
  const pending = pendingTexts(history)
  if (info.spamAt) {
    const state = spamStateOf(conv.context)
    if (state?.active) {
      // Una persona devolvió este chat al Empleado IA (interruptor o ficha): «No es spam».
      await deps.data.withTenant(ctx, (tx) =>
        clearSpam(tx, {
          tenantId,
          conv,
          leadId: input.lead.id,
          now,
          by: 'team',
          why: 'Una persona del equipo (al devolverle el chat al Empleado IA)',
          resume: false,
        }),
      )
      return false
    }
    // Chat nuevo de un contacto ya marcado: sigue callado salvo interés inmobiliario claro.
    if (intentOf(pending.join('\n')).intent >= INTENT_VETO) {
      await deps.data.withTenant(ctx, (tx) =>
        clearSpam(tx, {
          tenantId,
          conv,
          leadId: input.lead.id,
          now,
          by: 'auto',
          why: pending.join(' '),
        }),
      )
      return false
    }
    await deps.data.withTenant(ctx, (tx) =>
      markSpam(tx, {
        tenantId,
        conv,
        leadId: input.lead.id,
        category: 'other',
        detail: 'ya estaba marcado como spam',
        source: 'detector',
        now,
        carried: true,
      }),
    )
    await trace(deps, input, { kind: 'carried' })
    return true
  }
  const cfg = await settingsFor(deps, tenantId)
  if (!cfg.enabled || info.spamClearedAt) return false
  const verdict: SpamVerdict = classifySpam({
    pending,
    history: history.filter((m) => m.role === 'user').map((m) => m.content),
    sensitivity: cfg.sensitivity,
    foreign: isForeign(info.phone ?? input.phone),
    knownClient: info.knownClient,
    trustedHosts: portalHosts(deps),
  })
  if (verdict.verdict !== 'spam') return false
  await deps.data.withTenant(ctx, (tx) =>
    markSpam(tx, {
      tenantId,
      conv,
      leadId: input.lead.id,
      category: verdict.category,
      detail: verdict.detail,
      source: 'detector',
      now,
    }),
  )
  await trace(deps, input, {
    kind: 'detector',
    category: verdict.category,
    score: verdict.score,
    signals: verdict.signals.slice(0, 6),
  })
  // «Decidió no responder» plegado bajo el mensaje del cliente en la Bandeja (como el antiabuso).
  await recordTurnTrace(deps, {
    tenantId,
    conversationId: conv.id,
    triggerMessageId: input.message.id,
    outcome: 'no_reply',
    reason: `Spam: ${verdict.detail}`,
    durationMs: 0,
  })
  return true
}

/**
 * Conversación EN PAUSA por spam: se reactiva sola si ESTE mensaje muestra interés inmobiliario
 * claro y ninguna señal de spam relevante. true = reactivada (el mensaje sigue su camino).
 */
export async function spamReactivate(deps: PipelineDeps, input: SpamGateInput): Promise<boolean> {
  const { tenantId, conv } = input
  if (!conv.botPaused || conv.botPausedReason !== 'spam' || conv.takenBy) return false
  const ctx = botCtx(tenantId)
  const [msg] = await deps.data.withTenant(ctx, (tx) =>
    tx
      .select({ content: messages.content })
      .from(messages)
      .where(and(eq(messages.id, input.message.id), eq(messages.tenantId, tenantId))),
  )
  const text = msg?.content ?? ''
  const cfg = await settingsFor(deps, tenantId)
  const a = analyzeText(text, portalHosts(deps))
  if (a.intent < INTENT_VETO || a.score >= SPAM_THRESHOLDS[cfg.sensitivity].hint) return false
  const now = deps.integrations.clock.now()
  await deps.data.withTenant(ctx, (tx) =>
    clearSpam(tx, { tenantId, conv, leadId: input.lead.id, now, by: 'auto', why: text }),
  )
  await logStep(deps, {
    tenantId,
    phone: input.phone,
    leadId: input.lead.id,
    whatsappMsgId: input.whatsappMsgId,
    step: 'spam_check',
    status: 'ok',
    details: { reason: 'spam_reactivated', intent: a.intent, labels: a.intentLabels },
  })
  return true
}
