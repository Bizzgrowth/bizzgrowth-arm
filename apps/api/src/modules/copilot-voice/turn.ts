import { and, asc, eq, sql } from 'drizzle-orm'
import { copilotVoiceCalls, whatsappChannels } from '../../db/schema'
import type { SendResult } from '../../integrations/whatsapp'
import { describeError, reportFailure } from '../copilot/errors'
import { type CopilotChat, directChatKey, type MemberRow, rateLimited } from '../copilot/gate'
import { answerHelp, isHelpRequest } from '../copilot/help'
import { isNo, isYes } from '../copilot/proposals'
import { replyInChat } from '../copilot/store'
import { withTurnTrace } from '../copilot/trace'
import { runCopilotTurn } from '../copilot/turn'
import type { InboundJob } from '../messaging/pipeline/shared'
import { type ResolvedChannel, resolveChannel } from '../whatsapp/channels'
import type { VoiceDeps, VoiceReply } from './calls'
import type { VoiceCallRow } from './usage'
import { lastPersonTurn, spokenNo, spokenYes, toSpeech } from './voice-text'

/*
 * PARIDAD CON EL COPILOTO DE TEXTO: un pedido dicho en la llamada entra al MISMO turno del
 * copiloto (`runCopilotTurn`, modules/copilot/turn.ts) como si la persona lo hubiera escrito en su
 * chat directo: mismas consultas y acciones, mismos permisos de su rol, la misma propuesta con su
 * resumen y el mismo SÍ que la ejecuta (con su auditoría y su traza). Nada de eso se duplica aquí.
 * Lo único distinto:
 *   - la respuesta no se envía por WhatsApp: se CAPTURA (la línea envuelta en un `Proxy` cuyo
 *     `sendText` guarda el texto) y vuelve al agente de voz para que la diga;
 *   - el «sí»/«no» que llega como pedido tiene que ser lo último que la persona DIJO según la
 *     transcripción del agente (`system__conversation_history`): si el modelo del agente se lo
 *     inventa, no se confirma nada;
 *   - la respuesta larga o con enlaces también se manda completa por WhatsApp.
 * Los pedidos de la llamada quedan en el hilo de la persona (Bandeja › Copiloto) con el id
 * `llamada:<id>:<n>` (así se marcan «en llamada»).
 */

/** Línea por QR de la inmobiliaria (el copiloto de texto solo responde por ahí). */
export async function copilotLine(deps: VoiceDeps, tenantId: string) {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: whatsappChannels.id })
        .from(whatsappChannels)
        .where(
          and(
            eq(whatsappChannels.tenantId, tenantId),
            eq(whatsappChannels.provider, 'evolution'),
            eq(whatsappChannels.status, 'connected'),
          ),
        )
        .orderBy(asc(whatsappChannels.createdAt))
        .limit(1),
    { readOnly: true },
  )
  if (!row) return null
  const ch = await resolveChannel(deps, tenantId, { channelId: row.id })
  return ch?.row.provider === 'evolution' ? ch : null
}

/** La línea con `sendText` capturado: lo que el copiloto «responde» vuelve a la llamada. */
function capturing(channel: ResolvedChannel, requestId: string) {
  const said: string[] = []
  let n = 0
  const sendText = async (_to: string, text: string): Promise<SendResult> => {
    said.push(text)
    n++
    return { messageId: `${requestId}:o${n}` }
  }
  const provider = new Proxy(channel.provider, {
    get: (target, key, receiver) =>
      key === 'sendText' ? sendText : Reflect.get(target, key, receiver),
  })
  return { channel: { ...channel, provider }, said }
}

const memberAddress = (m: MemberRow) => m.phone ?? ''

/** El pedido como un mensaje del chat directo de la persona (lo que espera el turno de texto). */
function voiceJob(
  channel: ResolvedChannel,
  member: MemberRow,
  call: VoiceCallRow,
  text: string,
  now: Date,
): InboundJob {
  return {
    tenantId: member.tenantId,
    channelId: channel.row.id,
    provider: 'evolution',
    channelType: 'whatsapp',
    from: member.phone ?? '',
    waIdentity: { phone: member.phone, lid: member.lid, bsuid: null },
    replyTo: memberAddress(member),
    messageId: `llamada:${call.id}:${call.requests + 1}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: member.name,
    timestamp: now.toISOString(),
  }
}

export async function voiceRequest(
  deps: VoiceDeps,
  a: {
    call: VoiceCallRow
    member: MemberRow
    pedido: string
    heard: { role: 'person' | 'agent'; text: string }[]
    now: Date
  },
): Promise<VoiceReply> {
  const { call, member, now } = a
  const text = a.pedido.replace(/\s+/g, ' ').trim().slice(0, 4000)
  if (!text) return { respuesta: '¿Qué necesitas? Te escucho.', colgar: false }
  // Confirmar o cancelar: solo si la persona LO DIJO (transcripción del agente, no su resumen).
  if (isYes(text) || isNo(text)) {
    const said = lastPersonTurn(a.heard)
    const ok = isYes(text) ? spokenYes(said) : spokenNo(said)
    if (!ok) {
      return {
        respuesta: isYes(text)
          ? 'Para hacer el cambio necesito oírte decir «sí». ¿Lo confirmas?'
          : 'No te entendí. ¿Cancelo el cambio? Dime «no» para cancelarlo o «sí» para hacerlo.',
        colgar: false,
      }
    }
  }
  const line = await copilotLine(deps, member.tenantId)
  if (!line) {
    return {
      respuesta:
        'No puedo atenderte ahora: la línea de WhatsApp del copiloto no está conectada. Avísale al administrador.',
      colgar: true,
    }
  }
  const chat: CopilotChat = { target: null, chat: directChatKey(member.id), group: false }
  if (await rateLimited(deps, member.tenantId, chat.chat, member.id, now)) {
    return { respuesta: 'Vas muy rápido. Dame un momento y me lo repites.', colgar: false }
  }
  const job = voiceJob(line, member, call, text, now)
  await deps.data.withSystem((tx) =>
    tx
      .update(copilotVoiceCalls)
      .set({ requests: sql`${copilotVoiceCalls.requests} + 1` })
      .where(eq(copilotVoiceCalls.id, call.id)),
  )
  const cap = capturing(line, job.messageId)
  const traceOf = { tenantId: member.tenantId, chat, member, requestId: job.messageId }
  await withTurnTrace(deps, traceOf, async () => {
    if (isHelpRequest(text)) {
      await answerHelp(deps, cap.channel, { chat, member, job })
      return
    }
    try {
      await runCopilotTurn(deps, { channel: cap.channel, chat, member, job, media: null })
    } catch (err) {
      const msg = await reportFailure(
        deps,
        member.tenantId,
        describeError(err),
        { stage: 'voice' },
        err,
      )
      await replyInChat(deps, cap.channel, {
        tenantId: member.tenantId,
        chat,
        to: job.replyTo,
        text: msg,
        member,
      })
    }
  })
  const full = cap.said.join('\n\n')
  const spoken = toSpeech(full)
  if (spoken.truncated || spoken.hadLinks) {
    // El detalle (y los enlaces) por WhatsApp. No se anota otra vez en el hilo: ya quedó (lo
    // capturado) y una salida más después del resumen rompería la regla del SÍ (yes-binding.ts).
    await line.provider
      .sendText(memberAddress(member), `📞 De tu llamada:\n\n${full}`)
      .catch((err: unknown) =>
        deps.logger.warn({ err: String(err), copilot: true }, 'llamada: no salió el detalle'),
      )
    return {
      respuesta: `${spoken.text} ${spoken.truncated ? 'Te mandé el detalle completo por WhatsApp.' : 'Te mandé el enlace por WhatsApp.'}`,
      colgar: false,
    }
  }
  return { respuesta: spoken.text || 'Listo.', colgar: false }
}
