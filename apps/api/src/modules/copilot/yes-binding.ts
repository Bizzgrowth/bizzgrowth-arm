import { and, desc, eq } from 'drizzle-orm'
import { copilotMessages } from '../../db/schema'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import type { ActionRow } from './proposals'

/*
 * Auditoría A2: ¿el SÍ está LIGADO al resumen pendiente? En un grupo debe citarlo (citar otra
 * respuesta no confirma). En un chat directo vale citarlo o un SÍ suelto si lo último que escribió
 * el copiloto en ese chat es ese resumen. si no, POR QUÉ, para explicárselo a la persona con
 * el texto de su tipo de chat (en un 1 a 1 no se exige citar).
 */

type Deps = Pick<PipelineDeps, 'data'>

/**
 * `no_summary` (el resumen no se pudo enviar), `quoted_other` (citó otro mensaje), `not_quoted`
 * (grupo sin cita) o `after_other` (chat directo: hubo otra respuesta del copiloto después).
 */
export type YesBinding =
  | 'bound'
  | 'no_summary'
  | 'quoted_other'
  | 'not_quoted'
  | 'after_other'
  /** Auditoría 2 (H-CARRERA): hay un pedido suyo posterior al resumen que aún no se respondió. */
  | 'correcting'

export async function yesBinding(
  deps: Deps,
  a: {
    tenantId: string
    chat: string
    group: boolean
    quotedId: string | null
    pending: ActionRow
    /** Id del mensaje del SÍ (no cuenta como pedido posterior). */
    messageId?: string | null
  },
): Promise<YesBinding> {
  const summary = a.pending.summaryMessageId
  if (!summary) return 'no_summary'
  if (a.quotedId) return a.quotedId === summary ? 'bound' : 'quoted_other'
  if (a.group) return 'not_quoted'
  // Lo que escribió el copiloto en ese chat desde el resumen (incluido). Si hay CUALQUIER otro
  // mensaje suyo con la misma hora o después, el SÍ suelto ya no es para ese resumen (ante un
  // empate de hora se rechaza: lo seguro es pedir que lo cite).
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          id: copilotMessages.providerMessageId,
          at: copilotMessages.createdAt,
          direction: copilotMessages.direction,
          status: copilotMessages.status,
        })
        .from(copilotMessages)
        .where(and(eq(copilotMessages.tenantId, a.tenantId), eq(copilotMessages.chat, a.chat)))
        .orderBy(desc(copilotMessages.createdAt))
        .limit(40),
    { readOnly: true },
  )
  const out = rows.filter((m) => m.direction === 'out')
  const mine = out.find((m) => m.id === summary)
  if (!mine) return 'after_other'
  if (out.some((m) => m.id !== summary && m.at.getTime() >= mine.at.getTime())) {
    return 'after_other'
  }
  // Auditoría 2 (H-CARRERA): otro pedido suyo DESPUÉS del que armó la propuesta (p. ej. «no,
  // mejor 3», que todavía está en la IA): el SÍ suelto no puede aplicar la propuesta vieja.
  const requestId = (a.pending.payload as { requestId?: string }).requestId
  const request = requestId ? rows.find((m) => m.id === requestId && m.direction === 'in') : null
  if (!request) return 'bound'
  const later = rows.some(
    (m) =>
      m.direction === 'in' &&
      m.status === 'handled' &&
      m.id !== requestId &&
      m.id !== (a.messageId ?? null) &&
      m.at.getTime() >= request.at.getTime(),
  )
  return later ? 'correcting' : 'bound'
}

const HOW_TO_QUOTE = '(mantén presionado el resumen › Responder)'
const NOTHING_YET = 'No hice nada todavía.'

/** En un GRUPO el SÍ debe citar el resumen (A2). */
export const QUOTE_THE_SUMMARY = `Para confirmar, responde *SÍ* citando el resumen de la propuesta ${HOW_TO_QUOTE}. ${NOTHING_YET}`

/** por qué el SÍ no se aplicó, según el motivo y el tipo de chat. */
export function yesNotBoundText(why: Exclude<YesBinding, 'bound'>, group: boolean): string {
  if (why === 'quoted_other') {
    return `El mensaje que citaste no es el resumen del cambio: responde *SÍ* citando el resumen ${HOW_TO_QUOTE}${group ? '' : ' o pídemelo de nuevo'}. ${NOTHING_YET}`
  }
  if (why === 'after_other') {
    return `Tu SÍ llegó después de otra respuesta mía y no sé si es para el cambio: responde *SÍ* citando el resumen ${HOW_TO_QUOTE} o pídemelo de nuevo. ${NOTHING_YET}`
  }
  if (why === 'correcting') {
    return `Espera, estoy actualizando la propuesta con tu corrección: te muestro el resumen nuevo y ahí me confirmas. ${NOTHING_YET}`
  }
  if (why === 'no_summary') {
    return `No pude enviarte el resumen del cambio, así que no lo puedo confirmar: pídemelo de nuevo. ${NOTHING_YET}`
  }
  return QUOTE_THE_SUMMARY
}
