import { and, eq, sql } from 'drizzle-orm'
import { messages } from '../../../db/schema'
import type { AgentRunResult } from '../../../integrations/ai/client'
import { botCtx } from '../store'
import { createdAtOf, type PipelineDeps } from './shared'

/*
 * UNA respuesta para los mensajes seguidos del cliente, aunque lleguen mientras la IA
 * piensa. La ventana (wait.ts) junta lo que llega ANTES de pensar; pero en producción el segundo
 * mensaje llegaba a los 6–9 s, ya con el turno en curso (la IA tarda 3–10 s), y salían dos
 * respuestas cruzadas (conv 7, 13 y 17 de los chats reales: «Hl» + «Bella» → dos saludos).
 * Ahora, si al volver la IA ya hay un mensaje NUEVO del cliente, la respuesta se descarta sin
 * enviar nada y el siguiente turno (ya encolado por ese mensaje) responde TODO junto.
 * Solo se descarta si el turno no dejó nada hecho fuera de la respuesta (buscar, ver fichas,
 * cupos o guardar datos del lead se repiten sin efecto); si agendó, escaló, pausó o canceló, se
 * envía como siempre. Y nunca pasado el tope de la ventana (antispam: aunque siga escribiendo,
 * al tope se responde).
 */

/** Acciones del turno que se pueden repetir sin efecto (lo demás ya cambió algo afuera). */
const REDO_SAFE_ACTIONS: ReadonlySet<string> = new Set([
  'lead_updated',
  'media_queued',
  'menu_offered',
  'out_of_role_blocked',
  'prompt_leak_blocked',
])

/** Motivo de la traza del turno descartado (Bandeja; nunca al cliente). */
export const SUPERSEDED_REASON =
  'El cliente escribió de nuevo mientras pensaba: no envió esta respuesta y contesta todo junto.'

/** ¿La respuesta de la IA se puede tirar y repetir el turno sin dejar nada a medias? Pura. */
export function turnCanBeRedone(result: AgentRunResult | null): boolean {
  if (!result || result.skipped_reason || result.escalated || !result.reply_text.trim()) {
    return false
  }
  return result.actions_performed.every((a) => REDO_SAFE_ACTIONS.has(a))
}

/** ¿Llegó un mensaje del cliente posterior al último que vio el turno? */
export async function customerWroteAgain(
  deps: Pick<PipelineDeps, 'data'>,
  a: { tenantId: string; conversationId: string; lastPendingId: string },
): Promise<boolean> {
  const [row] = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    tx
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, a.conversationId),
          eq(messages.role, 'user'),
          sql`${messages.createdAt} > ${createdAtOf(a.lastPendingId)}`,
        ),
      )
      .limit(1),
  )
  return Boolean(row)
}

/**
 * ¿Se descarta esta respuesta para contestar junto con lo nuevo? Solo antes del tope de la
 * ventana (`capAt`, contado desde el primer mensaje pendiente) y sin acciones irreversibles.
 */
export async function supersededTurn(
  deps: Pick<PipelineDeps, 'data'>,
  a: {
    tenantId: string
    conversationId: string
    lastPendingId: string
    /** Hora en que volvió la IA (reloj de la app). */
    now: Date
    capAt: Date
    result: AgentRunResult | null
  },
): Promise<boolean> {
  if (a.now.getTime() >= a.capAt.getTime() || !turnCanBeRedone(a.result)) return false
  return customerWroteAgain(deps, a)
}
