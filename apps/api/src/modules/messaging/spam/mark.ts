import type { SpamCategory, SpamSource } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { leads } from '../../../db/schema'
import { emitDomainEvent } from '../../../lib/domain-events'
import { type ConversationRow, insertMessage, setBotPaused } from '../store'
import { saveSpamState, spamStateOf } from './state'

/*
 * Marcar y desmarcar SPAM (en la transacción de quien llama). Marcar:
 *  1. el Empleado IA queda en pausa en ESA conversación con motivo `spam` (nunca se reanuda por
 *     tiempo: `ASSISTANT_PAUSE_REASONS` lo excluye de la auto-despausa y del aviso al asesor);
 *  2. `leads.spam_at`: el contacto no cuenta en las métricas y un chat nuevo suyo sigue callado;
 *  3. NOTA INTERNA con el motivo (la ve el equipo; nunca sale por WhatsApp ni llega a la IA);
 *  4. SIN escalación: el spam no es urgente; se revisa en la Bandeja › «Spam».
 * Desmarcar (persona: «No es spam»; o automático si escribe con interés inmobiliario claro):
 * reanuda, limpia `spam_at` y deja nota; si fue una persona, `spam_cleared_at` evita que el
 * detector lo vuelva a marcar solo.
 */

export const SPAM_NOTE_PREFIX = '🚫 Nota interna (no se envió al cliente).'

export const SPAM_CATEGORY_TEXT: Record<SpamCategory, string> = {
  promotion: 'publicidad de servicios',
  scam: 'posible estafa',
  phishing: 'intento de robo de datos (phishing)',
  chain: 'cadena',
  job_offer: 'oferta de empleo falsa',
  broadcast: 'mensaje masivo',
  company_bot: 'bot o vendedor de otra empresa',
  survey: 'encuesta automática',
  other: 'spam',
}

export interface MarkSpamInput {
  tenantId: string
  conv: ConversationRow
  leadId: string
  category: SpamCategory
  detail: string
  source: SpamSource
  now: Date
  /** El contacto ya estaba marcado (chat nuevo): nota corta, mismo motivo. */
  carried?: boolean
}

const clean = (s: string) =>
  s
    .trim()
    .replace(/[.\s]+$/, '')
    .slice(0, 300)

export function spamNote(category: SpamCategory, detail: string, source: SpamSource): string {
  const who = source === 'agent' ? 'El Empleado IA lo marcó como spam' : 'Lo marqué como spam'
  const why = clean(detail)
  return `${SPAM_NOTE_PREFIX} ${who} (${SPAM_CATEGORY_TEXT[category]})${why ? `: ${why}` : ''}. Ya no le responde y no cuenta como cliente. Si es un cliente real, toca «No es spam».`
}

export async function markSpam(tx: Tx, input: MarkSpamInput): Promise<{ alreadyPaused: boolean }> {
  const { tenantId, conv, leadId, now } = input
  const alreadyPaused = conv.botPaused && conv.botPausedReason === 'spam'
  if (!alreadyPaused) {
    await setBotPaused(tx, conv, true, 'spam')
    await emitDomainEvent(tx, tenantId, 'lead.bot_paused', {
      leadId,
      conversationId: conv.id,
      reason: 'spam',
    })
  }
  await tx
    .update(leads)
    .set({ spamAt: now })
    .where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId)))
  await saveSpamState(tx, conv.id, {
    active: true,
    category: input.category,
    detail: clean(input.detail),
    source: input.source,
    at: now.toISOString(),
    cleared_at: null,
    cleared_by: null,
  })
  if (!alreadyPaused) {
    await insertMessage(tx, {
      tenantId,
      conversationId: conv.id,
      leadId,
      role: 'system',
      content: input.carried
        ? `${SPAM_NOTE_PREFIX} Este contacto ya estaba marcado como spam: el Empleado IA no le responde. Si es un cliente real, toca «No es spam».`
        : spamNote(input.category, input.detail, input.source),
    })
  }
  return { alreadyPaused }
}

export interface ClearSpamInput {
  tenantId: string
  conv: ConversationRow
  leadId: string
  now: Date
  /** `team` = una persona («No es spam»); `auto` = escribió con interés inmobiliario claro. */
  by: 'team' | 'auto'
  /** Quién (persona) o qué escribió (automático), para la nota. */
  why: string
  /** Reanudar al Empleado IA (false si ya lo hizo otro camino, p. ej. «Devolver al asistente»). */
  resume?: boolean
}

export async function clearSpam(tx: Tx, input: ClearSpamInput): Promise<void> {
  const { tenantId, conv, leadId, now, by } = input
  const paused = conv.botPaused && conv.botPausedReason === 'spam'
  if (paused && input.resume !== false) {
    await setBotPaused(tx, conv, false, null)
    // `by: 'team'`: el Empleado IA atiende lo que el cliente dejó pendiente (outbox). En la
    // reactivación automática el mensaje sigue su camino normal (sin turno extra).
    await emitDomainEvent(tx, tenantId, 'lead.bot_unpaused', {
      leadId,
      conversationId: conv.id,
      ...(by === 'team' ? { by: 'team' as const } : {}),
    })
  }
  await tx
    .update(leads)
    .set(by === 'team' ? { spamAt: null, spamClearedAt: now } : { spamAt: null })
    .where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId)))
  const state = spamStateOf(conv.context)
  if (state) {
    await saveSpamState(tx, conv.id, {
      ...state,
      active: false,
      cleared_at: now.toISOString(),
      cleared_by: by,
    })
  }
  await insertMessage(tx, {
    tenantId,
    conversationId: conv.id,
    leadId,
    role: 'system',
    content:
      by === 'team'
        ? `${SPAM_NOTE_PREFIX} ${clean(input.why) || 'Una persona del equipo'} indicó que NO es spam: el Empleado IA vuelve a atender este chat y no lo volverá a marcar solo.`
        : `${SPAM_NOTE_PREFIX} Quité la marca de spam: escribió con interés inmobiliario («${clean(input.why).slice(0, 120)}»). El Empleado IA vuelve a atenderlo.`,
  })
}
