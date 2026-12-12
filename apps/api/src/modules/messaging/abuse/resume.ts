import { eq } from 'drizzle-orm'
import { conversations } from '../../../db/schema'
import { getPublishedAssistantConfig } from '../../assistant/runtime'
import { withLead } from '../conversation-kind'
import type { PipelineDeps } from '../pipeline/shared'
import { botCtx, type ConversationRow, logStep } from '../store'
import { budgetDetection } from './budget'
import { abuseSettingsOf } from './limits'
import { resumeAfterCooldown } from './pause'
import { type AbuseState, abuseStateOf, isAbusePause, saveAbuseState } from './state'

/*
 * Fin del ENFRIAMIENTO de una pausa del antiabuso. Dos caminos, la misma regla:
 *  - el cliente vuelve a escribir pasado el enfriamiento (`abuseResume`, desde `inbound.ts`): el
 *    mensaje sigue su camino normal;
 *  - nadie escribe (el cliente esperaba respuesta): el barrido de cada minuto
 *    (`sweep.ts`) reanuda y le devuelve el turno al Empleado IA, que contesta lo pendiente. Así
 *    un cliente real que el antiabuso tomó por bot nunca se queda sin respuesta.
 * Con el tope de costo aún superado, sigue en pausa (se vuelve a mirar después) sin otra nota.
 */

const isPause = (conv: ConversationRow) => conv.botPaused && !conv.takenBy

/** El tope de costo sigue superado: corre el enfriamiento otra vez y devuelve false. */
async function budgetStillOver(
  deps: PipelineDeps,
  tenantId: string,
  conv: ConversationRow,
  state: AbuseState,
  now: Date,
): Promise<boolean> {
  if (state.reason !== 'budget') return false
  const published = await getPublishedAssistantConfig(deps.data, tenantId)
  const cfg = abuseSettingsOf(published.config.nodes.rules)
  const still = await budgetDetection(
    deps,
    {
      tenantId,
      conversationId: conv.id,
      now,
      since: state.budget_since ? new Date(state.budget_since) : null,
    },
    cfg,
  )
  if (!still) return false
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    saveAbuseState(tx, conv.id, {
      ...state,
      resume_at: new Date(now.getTime() + cfg.cooldownMinutes * 60_000).toISOString(),
    }),
  )
  return true
}

export interface CooldownResumeInput {
  tenantId: string
  conv: ConversationRow
  leadId: string
  phone: string | null
  /** Desde cuándo vuelven a contar los detectores (`created_at` del último mensaje). */
  since: Date
  /** Quién lo reanuda (monitor). */
  via: 'message' | 'sweep'
}

/**
 * Reanuda si la pausa es del antiabuso y su enfriamiento ya terminó. true = reanudada (el
 * Empleado IA vuelve a responder).
 */
export async function resumeIfCooldownOver(
  deps: PipelineDeps,
  input: CooldownResumeInput,
): Promise<boolean> {
  const { tenantId, conv } = input
  if (!isPause(conv) || !isAbusePause(conv.botPausedReason)) return false
  const state = abuseStateOf(conv.context)
  if (!state.active || !state.resume_at) return false
  const now = deps.integrations.clock.now()
  if (now.getTime() < Date.parse(state.resume_at)) return false
  if (await budgetStillOver(deps, tenantId, conv, state, now)) return false
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    resumeAfterCooldown(tx, { tenantId, conv, leadId: input.leadId, since: input.since, now }),
  )
  await logStep(deps, {
    tenantId,
    phone: input.phone,
    leadId: input.leadId,
    step: 'spam_check',
    status: 'ok',
    details: { reason: 'abuse_cooldown_over', pause_reason: state.reason, via: input.via },
  })
  return true
}

/** Conversación (de un contacto) por id, dentro de su inmobiliaria. */
export async function contactConversationOf(
  deps: PipelineDeps,
  tenantId: string,
  conversationId: string,
): Promise<(ConversationRow & { leadId: string }) | null> {
  return deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [row] = await tx.select().from(conversations).where(eq(conversations.id, conversationId))
    return withLead(row)
  })
}
