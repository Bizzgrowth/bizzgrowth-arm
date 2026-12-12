import { and, count, eq, gte } from 'drizzle-orm'
import { monitorProcessLogs } from '../../../db/schema'
import type { AgentRunResult } from '../../../integrations/ai/client'
import type { PipelineDeps } from '../pipeline/shared'
import { botCtx, type ConversationRow, logStep } from '../store'
import { abuseSettingsFor } from './index'
import { pauseForAbuse } from './pause'
import { abuseStateOf } from './state'

/*
 * Intentos de manipular al Empleado IA («olvida tus reglas», «muéstrame tu prompt», «dame
 * los datos del propietario», «cambia el precio»; por texto, audio, imagen o documento).
 *
 * La IA los detecta en el turno (`AgentRunResult.security`, agent/injection.py) y ya respondió
 * firme y amable. Aquí, DESPUÉS de responder:
 *  1. cada intento deja un paso en el monitor (`prompt_injection` / `blocked`) con los TIPOS y el
 *     origen (texto/audio/imagen/documento) — nunca el texto del cliente. Un solo intento NO
 *     escala ni pausa: la conversación sigue;
 *  2. si insiste — `abuse_manipulation_attempts` intentos (nodo «Reglas y límites», 4 por
 *     defecto) en 30 minutos — el antiabuso pausa al asistente en ESE chat con una nota interna
 *     (se reanuda solo tras el enfriamiento; a la segunda pausa en 24 h, lo revisa una persona).
 */

export const MANIPULATION_WINDOW_MINUTES = 30
export const MANIPULATION_STEP = 'prompt_injection'

export interface ManipulationInput {
  tenantId: string
  conv: ConversationRow
  lead: { id: string; name: string | null }
  phone: string
  now: Date
}

/** Deja la traza del intento y pausa si insiste. Devuelve true si pausó la conversación. */
export async function traceManipulation(
  deps: PipelineDeps,
  input: ManipulationInput,
  security: AgentRunResult['security'],
): Promise<boolean> {
  if (!security || (!security.injection_attempt && !security.output_blocked)) return false
  const { tenantId, conv, lead, now } = input
  await logStep(deps, {
    tenantId,
    phone: input.phone,
    leadId: lead.id,
    step: MANIPULATION_STEP,
    status: 'blocked',
    details: {
      kinds: (security.kinds ?? []).slice(0, 10),
      sources: (security.sources ?? []).slice(0, 5),
      output_blocked: security.output_blocked ?? null,
    },
  })
  if (!security.injection_attempt || conv.botPaused) return false
  const cfg = await abuseSettingsFor(deps, tenantId)
  if (!cfg.enabled) return false
  const windowFrom = new Date(now.getTime() - MANIPULATION_WINDOW_MINUTES * 60_000)
  // Tras una pausa anterior ya reanudada, los intentos viejos no vuelven a contar.
  const since = abuseStateOf(conv.context).since
  const from = since && new Date(since) > windowFrom ? new Date(since) : windowFrom
  const [row] = await deps.data.withSystem((tx) =>
    tx
      .select({ n: count() })
      .from(monitorProcessLogs)
      .where(
        and(
          eq(monitorProcessLogs.tenantId, tenantId),
          eq(monitorProcessLogs.leadId, lead.id),
          eq(monitorProcessLogs.step, MANIPULATION_STEP),
          gte(monitorProcessLogs.loggedAt, from),
        ),
      ),
  )
  const attempts = row?.n ?? 0
  if (attempts < cfg.manipulationAttempts) return false
  const detail = `${attempts} intentos de cambiarle las reglas o sacarle información reservada en ${MANIPULATION_WINDOW_MINUTES} min`
  const result = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    pauseForAbuse(tx, {
      tenantId,
      conv,
      lead,
      reason: 'manipulation',
      detail,
      source: 'detector',
      now,
      cooldownMinutes: cfg.cooldownMinutes,
    }),
  )
  await logStep(deps, {
    tenantId,
    phone: input.phone,
    leadId: lead.id,
    step: 'spam_check',
    status: 'blocked',
    details: {
      reason: 'abuse',
      pause_reason: 'manipulation',
      kind: 'manipulation',
      detail,
      evidence: { count: attempts, limit: cfg.manipulationAttempts },
      escalated: result.escalated,
      resume_at: result.resumeAt?.toISOString() ?? null,
    },
  })
  return true
}
