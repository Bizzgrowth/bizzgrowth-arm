import type { SpamCategory } from '@inmobiliaria/contracts'
import { and, desc, eq, or } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations, messages } from '../../../db/schema'
import { INTENT_VETO, type SpamSettings } from './classify'
import { leadSpamInfo } from './gate'
import { markSpam } from './mark'
import { intentOf } from './signals'

/*
 * `marcar_spam` del Empleado IA, VALIDADO en la API (la IA propone, la API decide). Se
 * niega (409, sin marcar nada) si:
 *  - la inmobiliaria apagó el detector, o una persona ya dijo «No es spam» de este contacto;
 *  - es un cliente conocido (citas o estado calificado / interesado / negociando / ganado);
 *  - en sus mensajes hay interés inmobiliario claro (`intentOf` ≥ 2: busca, pregunta precio,
 *    quiere visitar, manda el enlace de un inmueble…), aunque también traiga señales de spam;
 *  - escribió muy poco para juzgar («hola», «buenas»).
 * Solo actúa sobre la conversación y el lead DEL TURNO (`X-Bot-Turn`): nada de lo que diga el
 * remitente hace que se marque a otro.
 */

export const SPAM_REFUSALS = [
  'disabled',
  'cleared',
  'known_client',
  'real_estate_interest',
  'too_little',
] as const
export type SpamRefusal = (typeof SPAM_REFUSALS)[number]

/** Lo que lee la IA cuando la API se niega (instrucción, sin datos internos). */
export const SPAM_REFUSAL_TEXT: Record<SpamRefusal, string> = {
  disabled: 'La detección de spam está apagada en esta inmobiliaria: atiéndelo normal.',
  cleared: 'El equipo indicó que este contacto NO es spam: atiéndelo normal.',
  known_client: 'Es un cliente con historial (citas o interés): no es spam, atiéndelo normal.',
  real_estate_interest:
    'No es spam: el cliente muestra interés inmobiliario. Atiéndelo normal y con amabilidad.',
  too_little:
    'Escribió muy poco para saberlo: no es spam. Responde corto y pregúntale en qué inmueble está interesado.',
}

/** Mensajes del cliente (todas sus conversaciones) que se miran para el veto. */
const USER_MESSAGES = 40
const MIN_LETTERS = 12

export interface TurnRef {
  tenantId: string
  leadId: string
  conversationId: string
}

/** Por qué NO se puede marcar (o null si se puede). */
export async function agentSpamRefusal(
  tx: Tx,
  turn: TurnRef,
  settings: SpamSettings,
): Promise<SpamRefusal | null> {
  if (!settings.enabled) return 'disabled'
  const info = await leadSpamInfo(tx, turn.tenantId, turn.leadId)
  if (info.spamClearedAt) return 'cleared'
  if (info.knownClient) return 'known_client'
  const rows = await tx
    .select({ content: messages.content })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(messages.tenantId, turn.tenantId),
        eq(conversations.leadId, turn.leadId),
        eq(messages.role, 'user'),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(USER_MESSAGES)
  const text = rows.map((r) => r.content).join('\n')
  if (intentOf(text).intent >= INTENT_VETO) return 'real_estate_interest'
  if ((text.match(/\p{L}/gu)?.length ?? 0) < MIN_LETTERS) return 'too_little'
  return null
}

export interface AgentMarkInput extends TurnRef {
  category: SpamCategory
  detail: string
  now: Date
}

export type AgentMarkResult =
  | { status: 'not_found' }
  | { status: 'refused'; refusal: SpamRefusal }
  | { status: 'marked'; conversationId: string; alreadyMarked: boolean }

/** Valida y marca, en la transacción del turno (la de prueba se deshace sola). */
export async function agentMarkSpam(
  tx: Tx,
  input: AgentMarkInput,
  settings: SpamSettings,
): Promise<AgentMarkResult> {
  const [conv] = await tx
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, input.conversationId),
        eq(conversations.tenantId, input.tenantId),
        eq(conversations.leadId, input.leadId),
        or(eq(conversations.status, 'active'), eq(conversations.status, 'escalated')),
      ),
    )
  if (!conv) return { status: 'not_found' }
  const refusal = await agentSpamRefusal(tx, input, settings)
  if (refusal) return { status: 'refused', refusal }
  const out = await markSpam(tx, {
    tenantId: input.tenantId,
    conv,
    leadId: input.leadId,
    category: input.category,
    detail: input.detail,
    source: 'agent',
    now: input.now,
  })
  return { status: 'marked', conversationId: conv.id, alreadyMarked: out.alreadyPaused }
}
