import { COPILOT_PROPERTY_FIELDS } from '@inmobiliaria/contracts'
import type { CopilotInvalidReason, CopilotRunResult } from '../../integrations/ai/copilot'
import { noteStep } from '../../lib/step-trace'
import { resolveLlmChain } from '../ai-providers/chain'
import { recordAiUsage } from '../ai-usage/record'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { capabilitiesFor, type QueryOffer } from './actions/registry'
import type { buildContext } from './context'
import type { CopilotFailure } from './errors'
import type { MemberRow } from './gate'
import type { CopilotScope } from './scope'

/*
 * llamada a la IA del copiloto (`/copilot/run`) con el contexto de UNA inmobiliaria y su
 * consumo en `ai_usage_*` (fuente `copilot`). el servicio de IA ya reintenta UNA vez con la
 * retroalimentación de qué no sirvió; si aun así no sirve, devuelve el MOTIVO (`invalid_reason`,
 * un código sin datos del pedido) que aquí se convierte en un mensaje útil para la persona.
 */

export async function askAi(
  deps: PipelineDeps,
  a: {
    tenantId: string
    tenantName: string
    timezone: string
    now: Date
    member: MemberRow
    scope: CopilotScope
    text: string
    quoted: string | null
    /** el citado es una respuesta del copiloto a OTRA persona (solo contexto). */
    quotedForOther: boolean
    images: number
    history: { role: 'user' | 'assistant'; name?: string; text: string }[]
    context: Awaited<ReturnType<typeof buildContext>>
    pending: { ai?: unknown; summary?: string } | null
    /** estado real de las funciones para esta persona (`describeFeatures`). */
    features: string[]
    /** nombres de los destinos del equipo (sin números). */
    teamDestinations?: string[]
    /** consultas que dependen del estado de la inmobiliaria (búsqueda en internet). */
    offer?: QueryOffer
  },
): Promise<CopilotRunResult | null> {
  const ai = deps.integrations.ai
  if (!ai.configured || !ai.runCopilot) return null
  const started = Date.now()
  const { refs: _refs, ...data } = a.context
  const out = await ai
    .runCopilot({
      llm: await resolveLlmChain(deps),
      mode: 'turn',
      tenant: { id: a.tenantId, name: a.tenantName, timezone: a.timezone },
      now: a.now.toISOString(),
      member: { name: a.member.name, can_edit: a.member.canEdit },
      message: {
        text: a.text,
        quoted_text: a.quoted,
        quoted_for_other: a.quotedForOther,
        images: a.images,
      },
      history: a.history,
      capabilities: capabilitiesFor(a.member, a.scope, a.offer),
      features: a.features,
      team_destinations: a.member.canEdit ? (a.teamDestinations ?? []) : [],
      editable_fields: a.member.canEdit
        ? Object.entries(COPILOT_PROPERTY_FIELDS).map(([key, label]) => ({ key, label }))
        : [],
      ...data,
      pending: a.pending ? { ops: a.pending.ai ?? [], summary: a.pending.summary ?? '' } : null,
    })
    .catch((err: unknown) => {
      deps.logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'copiloto: IA')
      return null
    })
  await recordAiUsage(deps, {
    tenantId: a.tenantId,
    source: 'copilot',
    leadId: null,
    conversationId: null,
    version: null,
    usage: out?.usage ?? null,
    tools: [],
    durationMs: Date.now() - started,
    outcome: out && !out.fallback ? 'ok' : out ? 'fallback' : 'error',
    timezone: a.timezone,
    occurredAt: a.now,
  })
  // consumo y resultado de la IA en la traza del turno (sin el pedido ni la respuesta).
  noteStep('copilot_ai', out && !out.fallback ? 'ok' : 'error', {
    outcome: out ? (out.intent ? 'ok' : (out.error ?? 'invalid')) : 'unavailable',
    provider: out?.usage?.provider ?? null,
    model: out?.usage?.model ?? null,
    tokens_in: out?.usage?.tokens_in ?? 0,
    tokens_out: out?.usage?.tokens_out ?? 0,
    duration_ms: Date.now() - started,
    retries: out?.retries ?? 0,
    invalid_reason: out?.invalid_reason ?? null,
  })
  return out
}

const AGAIN = 'No hice ningún cambio.'

/** qué decirle a la persona según POR QUÉ la respuesta de la IA no sirvió (tras reintentar). */
export function invalidFailure(reason: CopilotInvalidReason | null | undefined): CopilotFailure {
  const message =
    reason === 'unknown_ref'
      ? `No identifiqué a cuál apartamento, cliente o cita te refieres. Dímelo con su número o nombre (p. ej. «el 101» o «Daniel»). ${AGAIN}`
      : reason === 'action_not_allowed'
        ? `Eso no lo puedo hacer por aquí (o tu nivel no lo permite). Escribe «ayuda» para ver lo que sí puedo. ${AGAIN}`
        : reason === 'field_not_editable' || reason === 'missing_changes'
          ? `No entendí qué dato cambiar. Dímelo así: «cambia las habitaciones del 101 a 3». ${AGAIN}`
          : `No entendí bien el pedido. ¿Me lo dices de otra forma? Si mezclaste varias cosas, pídemelas una por una. ${AGAIN}`
  return { code: 'ai_invalid', message }
}

export const AI_UNAVAILABLE: CopilotFailure = {
  code: 'ai_unavailable',
  message:
    'No pude atender tu pedido: la IA no está respondiendo en este momento. Inténtalo en unos minutos (no hice ningún cambio).',
}
