import type { AssistantPauseReason } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations } from '../../../db/schema'
import { emitDomainEvent } from '../../../lib/domain-events'
import { createEscalationDedup } from '../escalations'
import { type ConversationRow, insertMessage, setBotPaused } from '../store'
import {
  ABUSE_ESCALATION_REASON,
  ABUSE_SIGNALS,
  COOLDOWN_REASONS,
  ESCALATE_REASONS,
} from './limits'
import { type AbuseState, abuseStateOf, recentStrikes, saveAbuseState } from './state'

/*
 * Pausa del asistente por abuso (detectores deterministas o la herramienta
 * `pausar_conversacion` del propio asistente). En UNA transacción:
 *  1. el asistente queda en pausa en ESA conversación con un motivo de `ASSISTANT_PAUSE_REASONS`;
 *  2. NOTA INTERNA (`messages.role = 'system'`): la ve el equipo en la Bandeja y en la ficha del
 *     lead; nunca sale por WhatsApp (ninguna ruta de envío lee mensajes `system`) ni llega a la IA
 *     (la ventana y `consultar_historial` solo leen `user`/`assistant`);
 *  3. escalación de prioridad normal (la más baja) `assistant_paused`, deduplicada por lead, si
 *     el motivo lo pide: avisa al asesor por el outbox;
 *  4. enfriamiento (`resume_at`) o, si ya hubo otra pausa automática en 24 h o lo decidió el
 *     asistente, solo una persona la reanuda («Devolver al asistente»). al vencer, el
 *     barrido (`sweep.ts`) la reanuda aunque nadie escriba y el Empleado IA contesta lo pendiente.
 * El cliente nunca recibe nada por esto y nadie queda marcado como spam ni excluido.
 */

export type PauseSource = 'detector' | 'agent'

export interface AbusePauseInput {
  tenantId: string
  conv: ConversationRow
  lead: { id: string; name: string | null }
  reason: AssistantPauseReason
  /** Por qué (lenguaje simple): "6 mensajes idénticos en 2 min". */
  detail: string
  source: PauseSource
  /** Reloj de la API (enfriamiento y avisos). */
  now: Date
  /** Enfriamiento del nodo Reglas y límites (minutos). */
  cooldownMinutes: number
}

export interface AbusePauseResult {
  note: string
  resumeAt: Date | null
  escalated: boolean
  alreadyPaused: boolean
}

const HINT: Record<AssistantPauseReason, string> = {
  flood: 'llegó una ráfaga de mensajes',
  repeated: 'parece un bot ajeno o un error de envío',
  gibberish: 'no se entienden',
  bot_detected: 'parece un bot ajeno o un contestador automático',
  budget: 'se alcanzó el tope de respuestas de IA (protege el costo)',
  agent_pause: 'lo decidió el Empleado IA',
  manipulation: 'insiste en manipular al Empleado IA',
  // la pausa por spam la hace `messaging/spam` (sin escalación); aquí solo por el tipo.
  spam: 'es spam (publicidad, estafa o mensaje masivo)',
}

const NOTE_PREFIX = '🛡️ Nota interna (no se envió al cliente).'

export function pauseNote(
  reason: AssistantPauseReason,
  detail: string,
  resumeMinutes: number | null,
): string {
  const resume =
    resumeMinutes === null
      ? 'No se reanuda solo: revisa la conversación y enciende el interruptor «Empleado IA» del chat si es un cliente real.'
      : `Se reanuda solo en ${resumeMinutes} min (y contesta lo pendiente), o antes con el interruptor «Empleado IA» del chat.`
  const why = detail.trim().replace(/[.\s]+$/, '')
  return `${NOTE_PREFIX} Pausé al Empleado IA: ${why}, ${HINT[reason]}. ${resume} Los mensajes se siguen guardando.`
}

/** Pausa + nota interna + escalación (si aplica) + estado del antiabuso. */
export async function pauseForAbuse(tx: Tx, input: AbusePauseInput): Promise<AbusePauseResult> {
  const { tenantId, conv, lead, reason, source, now } = input
  const state = abuseStateOf(conv.context)
  const strikes = recentStrikes(state, now)
  const cooldown = !COOLDOWN_REASONS.has(reason)
    ? null
    : reason === 'bot_detected'
      ? Math.min(input.cooldownMinutes, ABUSE_SIGNALS.bot.cooldownMaxMinutes)
      : input.cooldownMinutes
  // Segunda pausa automática en 24 h (salvo el tope de costo, que no es culpa del cliente).
  const humanOnly =
    cooldown === null || (source === 'agent' ? true : reason !== 'budget' && strikes.length > 0)
  const resumeMinutes = humanOnly ? null : cooldown
  const resumeAt = resumeMinutes === null ? null : new Date(now.getTime() + resumeMinutes * 60_000)
  const note = pauseNote(reason, input.detail, resumeMinutes)

  const alreadyPaused = conv.botPaused
  if (!alreadyPaused) {
    await setBotPaused(tx, conv, true, reason)
    await emitDomainEvent(tx, tenantId, 'lead.bot_paused', {
      leadId: lead.id,
      conversationId: conv.id,
      reason,
    })
  }
  await insertMessage(tx, {
    tenantId,
    conversationId: conv.id,
    leadId: lead.id,
    role: 'system',
    content: note,
  })
  let escalated = false
  if (ESCALATE_REASONS.has(reason) || humanOnly) {
    await createEscalationDedup(
      tx,
      tenantId,
      {
        leadId: lead.id,
        conversationId: conv.id,
        reason: ABUSE_ESCALATION_REASON,
        reasonDetail: note.slice(NOTE_PREFIX.length).trim(),
        priority: 'normal',
        origin: 'automatic',
        reporterName: lead.name,
      },
      now,
    )
    escalated = true
  }
  const next: AbuseState = {
    ...state,
    active: true,
    reason,
    resume_at: resumeAt?.toISOString() ?? null,
    cooldown_minutes: resumeMinutes,
    strikes: reason === 'budget' ? strikes : [...strikes, { reason, at: now.toISOString() }],
  }
  await saveAbuseState(tx, conv.id, next)
  return { note, resumeAt, escalated, alreadyPaused }
}

/** Fin del enfriamiento: el asistente vuelve a responder y queda una nota interna. */
export async function resumeAfterCooldown(
  tx: Tx,
  input: { tenantId: string; conv: ConversationRow; leadId: string; since: Date; now: Date },
): Promise<void> {
  const { tenantId, conv, leadId, now } = input
  const state = abuseStateOf(conv.context)
  const minutes = state.cooldown_minutes
  await setBotPaused(tx, conv, false, null)
  if (conv.status === 'escalated') {
    await tx.update(conversations).set({ status: 'active' }).where(eq(conversations.id, conv.id))
  }
  await emitDomainEvent(tx, tenantId, 'lead.bot_unpaused', { leadId, conversationId: conv.id })
  await insertMessage(tx, {
    tenantId,
    conversationId: conv.id,
    leadId,
    role: 'system',
    content: `${NOTE_PREFIX} Reanudé al Empleado IA: terminó el enfriamiento${minutes ? ` de ${minutes} min` : ''}.`,
  })
  await saveAbuseState(tx, conv.id, {
    ...state,
    active: false,
    reason: null,
    resume_at: null,
    cooldown_minutes: null,
    since: input.since.toISOString(),
    budget_since: state.reason === 'budget' ? state.budget_since : now.toISOString(),
  })
}
