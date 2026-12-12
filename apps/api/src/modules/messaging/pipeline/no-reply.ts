import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations } from '../../../db/schema'
import type { AgentRunResult } from '../../../integrations/ai/client'
import type { TurnAssistant } from '../../assistant/agent-request'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { maskSensitive } from '../assistant-activity/trace'
import { notify } from '../notifier'
import { botCtx, insertMessage, leadContactLabel, logStep, staffRecipient } from '../store'
import type { PipelineDeps } from './shared'
import type { Turn } from './turn'

/*
 * «SIN RESPUESTA»: el Empleado IA decide que ESTE turno no necesita respuesta (herramienta
 * `sin_respuesta` de la IA → `skipped_reason: 'no_reply'` con `no_reply_reason`). Lo decide la IA
 * con el contexto (un «ok, gracias 👍», un sticker de despedida); aquí no se mira ninguna palabra.
 *  - No se envía nada al cliente, no se pausa, no se escala y no cuenta como falla de la IA.
 *  - El «escribiendo…» se apaga como en cualquier turno sin respuesta (`paused`) y queda la
 *    traza plegable «Decidió no responder ›» con el motivo; el monitor registra el paso `no_reply`.
 *  - Lo pendiente queda atendido (`last_processed_at`): si el cliente vuelve a escribir, el
 *    siguiente turno es normal.
 * Tope de seguridad: los «sin respuesta» SEGUIDOS de la conversación se cuentan en
 * `conversations.context.no_reply.streak` (jsonb que ya existía, como el antiabuso: sin
 * migración). Si ya hubo `no_reply_max_streak` seguidos (nodo «Reglas y límites», por defecto 3),
 * el siguiente se trata como posible falla, sin dejar de ser liviano: nota interna en el chat (la
 * Bandeja la ve al instante; nunca sale al cliente) y aviso al asesor asignado o, sin él, al equipo
 * por el canal de avisos internos de siempre (`notify`: WhatsApp de la inmobiliaria o correo, como
 * «escribió y el Empleado IA está en pausa»). Sin pausa ni escalación. Cualquier turno que no
 * termine en «sin respuesta» reinicia la cuenta (también tras el aviso).
 */

export const NO_REPLY_SKIP = 'no_reply'
const REASON_MAX = 300
const NOTE_PREFIX = '🛡️ Nota interna (no se envió al cliente).'

/** «Sin respuesta» seguidos guardados en `conversations.context` (tolerante a formas raras). */
export function noReplyStreakOf(context: unknown): number {
  const raw =
    context && typeof context === 'object' ? (context as Record<string, unknown>).no_reply : null
  const n = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).streak : null
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0
}

/** Guarda la cuenta (solo la clave `no_reply`; el resto de `context` queda igual). */
async function saveStreak(tx: Tx, conversationId: string, streak: number) {
  await tx
    .update(conversations)
    .set({
      context: sql`coalesce(${conversations.context}, '{}'::jsonb) || jsonb_build_object('no_reply', ${JSON.stringify({ streak })}::jsonb)`,
    })
    .where(eq(conversations.id, conversationId))
}

/** Motivo que dio la IA, enmascarado y acotado (texto interno). */
export function noReplyMotive(result: AgentRunResult): string {
  const raw = (result.no_reply_reason ?? '').replace(/\s+/g, ' ').trim()
  const text = maskSensitive(raw).replace(/[.\s]+$/, '')
  if (!text) return 'sin motivo'
  return text.length <= REASON_MAX ? text : `${text.slice(0, REASON_MAX - 1).trimEnd()}…`
}

/** Texto de la traza de un «sin respuesta» normal (también el del chat de prueba). */
export function noReplyTraceReason(motive: string): string {
  return `Motivo: ${motive}. El chat sigue activo: si el cliente vuelve a escribir, responde normal.`
}

export function noReplyNote(streak: number, motive: string): string {
  return `${NOTE_PREFIX} El Empleado IA decidió no responder ${streak} veces seguidas; revisa el chat. Último motivo: ${motive}. Sigue activo: si el cliente escribe algo que pida respuesta, contesta normal.`
}

/**
 * El turno terminó en «sin respuesta»: cuenta, monitor y, si se pasó del tope, nota interna y
 * aviso al equipo. Devuelve el texto de la traza. Lo pendiente queda atendido (`markProcessed`).
 */
export async function settleNoReply(
  deps: PipelineDeps,
  turn: Turn,
  a: {
    result: AgentRunResult
    assistant: TurnAssistant
    /** Vía del turno: el aviso al equipo sale por ella si es WhatsApp (si no, la predeterminada). */
    channel: ResolvedChannel | null
    markProcessed: () => Promise<unknown>
  },
): Promise<string> {
  const { job, conv, lead } = turn
  const { tenantId } = job
  const motive = noReplyMotive(a.result)
  const limit = a.assistant.config.nodes.rules.no_reply_max_streak
  const previous = noReplyStreakOf(conv.context)
  const overLimit = previous >= limit
  const streak = previous + 1
  const staff = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    await saveStreak(tx, conv.id, overLimit ? 0 : streak)
    if (!overLimit) return null
    await insertMessage(tx, {
      tenantId,
      conversationId: conv.id,
      leadId: lead.id,
      role: 'system',
      content: noReplyNote(streak, motive),
    })
    return staffRecipient(tx, tenantId, lead.assignedTo, turn.info.settings)
  })
  let notified = false
  if (staff) {
    const name = lead.name ?? 'Un cliente'
    const sent = await notify(deps, {
      tenantId,
      ...((job.channelType ?? 'whatsapp') === 'whatsapp' ? { channel: a.channel } : {}),
      recipient: { phone: staff.phone, name: staff.name, email: staff.email, type: staff.type },
      text: `🔕 El Empleado IA decidió no responder ${streak} veces seguidas a ${name} (${leadContactLabel(lead)}); revisa el chat. Último motivo: ${motive}`,
      emailSubject: `Revisa el chat de ${name}: el Empleado IA no respondió ${streak} veces seguidas`,
    })
    notified = sent.whatsapp || sent.email
  }
  await logStep(deps, {
    tenantId,
    phone: job.phone,
    leadId: lead.id,
    step: 'no_reply',
    status: overLimit ? 'error' : 'skipped',
    details: { reason: motive, streak, limit, ...(overLimit ? { team_notified: notified } : {}) },
  })
  await a.markProcessed()
  return overLimit
    ? `Decidió no responder ${streak} veces seguidas (tope: ${limit}): se dejó una nota interna y se avisó al equipo para que revise el chat. Sigue activo. Motivo: ${motive}.`
    : noReplyTraceReason(motive)
}

/** El turno NO terminó en «sin respuesta»: la cuenta vuelve a cero (solo si había algo). */
export async function resetNoReplyStreak(
  deps: PipelineDeps,
  tenantId: string,
  conv: { id: string; context: unknown },
): Promise<void> {
  if (noReplyStreakOf(conv.context) === 0) return
  await deps.data.withTenant(botCtx(tenantId), (tx) => saveStreak(tx, conv.id, 0))
}
