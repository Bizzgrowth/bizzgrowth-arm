import {
  COPILOT_VOICE_CALL_STATUSES,
  COPILOT_VOICE_REJECT_REASONS,
  type CopilotCallView,
} from '@inmobiliaria/contracts'
import { and, desc, eq, lt } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { copilotVoiceCalls } from '../../db/schema'

/*
 * Las LLAMADAS en el hilo de la persona (Bandeja › Copiloto, solo administradores por RLS):
 * una tarjeta por llamada con su estado, duración, PIN verificado, pedidos, transcripción (con el
 * PIN tachado) y si se le envió el resumen. Los pedidos y respuestas de la llamada ya están en el
 * hilo como mensajes (id `llamada:<llamada>:<n>`), con su traza y sus propuestas.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Persona del chat directo (`directo:<id>`) o null (grupo: allí no hay llamadas). */
export const callMemberOf = (chat: string) => {
  const id = chat.startsWith('directo:') ? chat.slice('directo:'.length) : ''
  return UUID_RE.test(id) ? id : null
}

/** ¿El mensaje se dijo dentro de una llamada? (pedido `llamada:<id>:<n>` o su respuesta). */
export const isCallMessage = (providerMessageId: string | null) =>
  Boolean(providerMessageId?.startsWith('llamada:'))

const pick = <T extends string>(list: readonly T[], v: string | null): T | null =>
  v && (list as readonly string[]).includes(v) ? (v as T) : null

const transcriptOf = (raw: unknown): CopilotCallView['transcript'] => {
  if (!Array.isArray(raw)) return null
  return raw.flatMap((t) => {
    const r = t as { role?: unknown; text?: unknown }
    const role = r.role === 'person' ? 'person' : r.role === 'copilot' ? 'copilot' : null
    return role && typeof r.text === 'string' ? [{ role, text: r.text.slice(0, 2000) }] : []
  })
}

export async function callRows(tx: Tx, chat: string, before: Date | null, limit: number) {
  const memberId = callMemberOf(chat)
  if (!memberId) return []
  const rows = await tx
    .select()
    .from(copilotVoiceCalls)
    .where(
      and(
        eq(copilotVoiceCalls.memberId, memberId),
        before ? lt(copilotVoiceCalls.startedAt, before) : undefined,
      ),
    )
    .orderBy(desc(copilotVoiceCalls.startedAt), desc(copilotVoiceCalls.id))
    .limit(limit)
  return rows.map((c) => ({
    id: c.id,
    at: c.startedAt,
    memberId: c.memberId,
    call: {
      status: pick(COPILOT_VOICE_CALL_STATUSES, c.status) ?? 'ended',
      reason: pick(COPILOT_VOICE_REJECT_REASONS, c.reason),
      startedAt: c.startedAt.toISOString(),
      endedAt: c.endedAt?.toISOString() ?? null,
      durationSecs: c.durationSecs,
      pinVerified: c.pinVerifiedAt !== null,
      requests: c.requests,
      transcript: transcriptOf(c.transcript),
      summarySent: c.summarySentAt !== null,
    } satisfies CopilotCallView,
  }))
}
