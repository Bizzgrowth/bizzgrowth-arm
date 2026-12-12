import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm'
import { conversationContext, inboundDedup } from '../../../db/schema'
import { getPublishedAssistantConfig } from '../../assistant/runtime'
import { botCtx } from '../store'
import type { InboundJob, PipelineDeps } from './shared'

/*
 * VENTANA antes de responder (debounce del turno). Los tres valores los edita cada
 * inmobiliaria en el nodo «Reglas y límites» del Empleado IA y aplican al publicar:
 *  - mínimo: silencio tras el ÚLTIMO mensaje del cliente antes de pensar;
 *  - máximo: si al cumplirse el mínimo el cliente ESTÁ ESCRIBIENDO (presencia de WhatsApp por QR,
 *    `conversation_context.customer_typing_at` posterior a su último mensaje) se espera hasta aquí;
 *    si deja de escribir antes, se responde ya. Sin presencia (Meta, Instagram) manda el mínimo;
 *  - tope: desde el PRIMER mensaje pendiente, como mucho este tiempo (antispam: aunque sigan
 *    llegando mensajes, corre UN turno con todo lo acumulado).
 * Los adjuntos ya no esperan 20 s fijos: la transcripción o descripción ocurre en el trabajo de
 * entrada ANTES de guardar el mensaje, así que «listo» = su trabajo terminó (`inbound_dedup.done_at`).
 * Mientras haya un mensaje del mismo contacto en proceso, el turno espera (con el mismo tope).
 */

export interface ReplyWindow {
  minSeconds: number
  maxSeconds: number
  capSeconds: number
}

/** Cada cuánto se vuelve a mirar mientras el cliente escribe o un adjunto se procesa. */
export const WINDOW_RECHECK_MS = 1000
/** Por debajo de esto se responde ya (la cola programa en segundos enteros). */
const RUN_NOW_MS = 250

export async function replyWindow(
  deps: Pick<PipelineDeps, 'data'>,
  tenantId: string,
): Promise<ReplyWindow> {
  const { rules } = (await getPublishedAssistantConfig(deps.data, tenantId)).config.nodes
  return {
    minSeconds: rules.reply_wait_min_seconds,
    maxSeconds: rules.reply_wait_max_seconds,
    capSeconds: rules.reply_wait_cap_seconds,
  }
}

export interface WindowInput {
  now: Date
  /** `created_at` del primer y del último mensaje pendiente del cliente. */
  firstAt: Date
  lastAt: Date
  window: ReplyWindow
  /** Último «escribiendo…» del cliente (null = no escribe o la vía no lo informa). */
  typingAt: Date | null
  /** Hay un mensaje del mismo contacto aún en su trabajo de entrada (adjunto en proceso). */
  inFlight: boolean
}

/** Milisegundos que aún hay que esperar antes de pensar la respuesta (0 = ya). Pura. */
export function windowDelayMs(w: WindowInput): number {
  const now = w.now.getTime()
  const capAt = w.firstAt.getTime() + w.window.capSeconds * 1000
  const untilCap = capAt - now
  if (untilCap <= RUN_NOW_MS) return 0
  if (w.inFlight) return Math.min(WINDOW_RECHECK_MS, untilCap)
  const last = w.lastAt.getTime()
  const quiet = last + w.window.minSeconds * 1000 - now
  if (quiet > RUN_NOW_MS) return Math.min(quiet, untilCap)
  const typing = w.typingAt !== null && w.typingAt.getTime() >= last
  const maxLeft = last + w.window.maxSeconds * 1000 - now
  if (typing && maxLeft > RUN_NOW_MS) return Math.min(WINDOW_RECHECK_MS, maxLeft, untilCap)
  return 0
}

/** Lo que mira la ventana en la base: presencia del cliente y mensajes suyos aún en proceso. */
export async function windowSignals(
  deps: Pick<PipelineDeps, 'data'>,
  a: { tenantId: string; conversationId: string; senderKey: string; capSeconds: number },
): Promise<{ typingAt: Date | null; inFlight: boolean }> {
  const [ctx] = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    tx
      .select({ typingAt: conversationContext.customerTypingAt })
      .from(conversationContext)
      .where(eq(conversationContext.conversationId, a.conversationId)),
  )
  const [busy] = await deps.data.withSystem((tx) =>
    tx
      .select({ id: inboundDedup.messageId })
      .from(inboundDedup)
      .where(
        and(
          eq(inboundDedup.tenantId, a.tenantId),
          eq(inboundDedup.senderKey, a.senderKey),
          isNotNull(inboundDedup.senderKey),
          isNull(inboundDedup.doneAt),
          // Un trabajo caído no frena para siempre: solo cuenta lo recibido dentro del tope.
          gt(inboundDedup.receivedAt, sql`now() - make_interval(secs => ${a.capSeconds})`),
        ),
      )
      .limit(1),
  )
  return { typingAt: ctx?.typingAt ?? null, inFlight: Boolean(busy) }
}

/** Fin del trabajo de entrada de un mensaje (haya terminado bien, descartado o con error). */
export async function markInboundDone(deps: Pick<PipelineDeps, 'data'>, job: InboundJob) {
  if (!job.messageId) return
  await deps.data.withSystem((tx) =>
    tx
      .update(inboundDedup)
      .set({ doneAt: sql`now()` })
      .where(
        and(
          eq(inboundDedup.provider, job.provider),
          eq(inboundDedup.messageId, `${job.channelId}:${job.messageId}`),
          isNull(inboundDedup.doneAt),
        ),
      ),
  )
}
