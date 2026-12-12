import { noteStep } from '../../lib/step-trace'
import { firstDelivery } from '../messaging/pipeline/inbound-media'
import { processMedia } from '../messaging/pipeline/media-understanding'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import type { ResolvedChannel } from '../whatsapp/channels'
import { attachToPending } from './album'
import { describeError, reportFailure } from './errors'
import {
  addressedToLine,
  authorizedMember,
  type CopilotChat,
  copilotChatOf,
  copilotEnabled,
  ignore,
  learnFromOwnGroupMessage,
  learnSelfLidFromQuote,
  type MemberRow,
  rateLimited,
} from './gate'
import { answerHelp, isHelpRequest } from './help'
import { handlePairing } from './pairing-redeem'
import { ensureSelfLid } from './self-lid'
import { type CopilotAttachment, type MediaRef, quoteOf, recordIn, replyInChat } from './store'
import { withTurnTrace } from './trace'
import { runCopilotTurn } from './turn'
import { enqueueVoicePlayback } from './voice-playback'
import { startVoiceLead, takeVoiceLead, type VoiceLead } from './voice-summary'

/*
 * ENTRADA DEL COPILOTO DEL EQUIPO en el pipeline (`inbound.ts`, antes de descartar grupos y
 * de crear leads). Devuelve true si el mensaje era del copiloto (atendido o descartado: nunca crea
 * lead ni chat). Filtros baratos primero y todos ANTES de la IA (gate.ts). Solo WhatsApp por QR
 * (Evolution): la API de Meta no admite grupos.
 */

/** Foto (o documento con imagen) del mensaje: solo la referencia, sin descargar nada. */
export function mediaOf(job: InboundJob): MediaRef | null {
  const ref = job.mediaRef
  if (!ref) return null
  const mime = ref.mimeType ?? ''
  if (job.type === 'image') return { id: ref.id, mime: mime || 'image/jpeg', kind: 'image' }
  if (job.type === 'document' && mime.startsWith('image/')) {
    return { id: ref.id, mime, kind: 'document', filename: ref.filename ?? null }
  }
  return null
}

/**
 * ¿trae algo que el copiloto pueda atender (texto o una foto)? Auditoría 2 (H-VACIO): sin
 * contar la mención a la línea (`@57…`): una mención sola no es un pedido.
 */
export const hasContent = (job: InboundJob) =>
  Boolean(job.text?.replace(/@\d{5,25}\b/g, '').trim()) || mediaOf(job) !== null || isVoice(job)

/** Nota de voz o audio. */
export const isVoice = (job: InboundJob) => job.type === 'audio' && Boolean(job.mediaRef)

export async function handleCopilot(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<boolean> {
  if ((job.channelType ?? 'whatsapp') !== 'whatsapp') return false
  if (job.fromMe) {
    // La línea escribió en un grupo: de ahí se aprende su LID (para reconocer las menciones).
    if (job.isGroup) await learnFromOwnGroupMessage(deps, job).catch(() => null)
    return false
  }
  // «COPILOTO 482913» (conectar el WhatsApp) va ANTES de todo, también del camino de clientes.
  if (await handlePairing(deps, channel, job)) return true
  const chat = await copilotChatOf(deps, job)
  if (!chat) return false
  if (!(await firstDelivery(deps, job))) return true
  // Un voto de encuesta (`pollUpdateMessage`, llega como `unknown`
  // sin texto) entró 5 veces al turno y la IA contestó «No me llegó el mensaje». Sin texto ni foto
  // (voto, reacción, protocolo, sticker, nota de voz, vacío) no hay pedido: se descarta en
  // silencio, sin IA y sin guardar nada (solo el paso `copilot_ignored`, motivo `no_text`).
  if (!hasContent(job)) {
    await ignore(deps, job, chat, 'no_text')
    return true
  }
  // interruptor general apagado = se ignora todo (grupos y chats directos), sin caché.
  if (!(await copilotEnabled(deps, job.tenantId))) {
    // la persona sigue siendo equipo (no se vuelve lead). En su chat directo queda la traza
    // «Descartado: el copiloto está apagado» en la Bandeja › Copiloto; siempre, el paso en el monitor.
    const memberId = chat.group ? null : chat.chat.slice('directo:'.length)
    if (memberId) {
      await withTurnTrace(
        deps,
        { tenantId: job.tenantId, chat, member: { id: memberId }, requestId: job.messageId },
        () => ignore(deps, job, chat, 'copilot_off'),
      )
    } else await ignore(deps, job, chat, 'copilot_off')
    return true
  }
  if (channel?.row.provider !== 'evolution') {
    await ignore(deps, job, chat, 'channel_not_qr')
    return true
  }
  const media = mediaOf(job)
  let addressed = await addressedToLine(deps, chat, job)
  // (punto 10): en un grupo la mención llega por LID; si no se reconoció y la línea aún no
  // conoce el suyo, se resuelve (una vez por grupo y cada 30 min a lo sumo) y se vuelve a mirar.
  if (!addressed && chat.group && (job.mentions?.length || job.quotedId)) {
    const lid = await ensureSelfLid(deps, channel, {
      tenantId: job.tenantId,
      group: chat.chat,
      label: chat.target?.label ?? null,
    }).catch((err: unknown) => {
      deps.logger.warn({ err: String(err), copilot: true }, 'copiloto: LID de la línea')
      return 'unresolved' as const
    })
    if (lid === 'resolved') addressed = await addressedToLine(deps, chat, job)
  }
  if (!addressed && !media) {
    await ignore(deps, job, chat, 'not_addressed')
    return true
  }
  const { member, reason } = await authorizedMember(deps, job)
  if (!member) {
    await ignore(deps, job, chat, reason ?? 'unknown_sender')
    return true
  }
  // (auditoría M4): el LID de la línea se aprende de una cita solo si la persona pasó.
  await learnSelfLidFromQuote(deps, chat, job).catch(() => null)
  if (!addressed) {
    // Álbum: fotos de una persona que PUEDE hacer cambios, sin mencionar al copiloto. Se guarda
    // solo la referencia para juntarla con el pedido de los minutos siguientes (sin descargar).
    // también para quien puede editar o analizar imágenes con IA (su foto es el origen).
    if (media && (member.canEdit || member.canImages || member.canAnalyze)) {
      if (await attachToPending(deps, channel, { chat, member, job, media })) return true
      await recordIn(deps, {
        tenantId: job.tenantId,
        chat,
        member,
        messageId: job.messageId,
        text: null,
        status: 'ignored',
        reason: 'album',
        media,
      })
    } else await ignore(deps, job, chat, 'not_addressed')
    return true
  }
  // desde aquí todo lo que pase con el pedido queda en su TRAZA (trace.ts, regla E5).
  const traceOf = { tenantId: job.tenantId, chat, member, requestId: job.messageId }
  await withTurnTrace(deps, traceOf, () => attend(deps, channel, { chat, member, job, media }))
  return true
}

/** Pedido de una persona reconocida y dirigido al copiloto (con su traza abierta). */
async function attend(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: { chat: CopilotChat; member: MemberRow; job: InboundJob; media: MediaRef | null },
): Promise<void> {
  const { chat, member, media } = a
  let job = a.job
  if (!member.canQuery && !member.canEdit) {
    await ignore(deps, job, chat, 'no_permission')
    return
  }
  if (await rateLimited(deps, job.tenantId, chat.chat, member.id, deps.integrations.clock.now())) {
    await ignore(deps, job, chat, 'rate_limited')
    return
  }
  // Nota de voz: se transcribe SOLO aquí, ya autorizada la persona y dirigida al copiloto (chat
  // directo, o en un grupo respondiendo a un mensaje suyo: un audio no lleva mención). Mismo
  // transcriptor que la IA de clientes (Configuración › Bandeja). Si no se entiende, se dice.
  let voice: CopilotAttachment | null = null
  let seconds: number | null = null
  if (isVoice(job)) {
    // la nota del equipo no pasa por el resumen de CLIENTES (tiene el suyo, abajo).
    const heard = await processMedia(deps, channel, job, 'customer', {
      clientSummary: false,
    }).catch(() => null)
    seconds = heard?.seconds ?? null
    const transcript = heard?.transcript?.trim()
    // el audio ya quedó en el almacenamiento PRIVADO: su referencia va al hilo (Bandeja ›
    // Copiloto lo reproduce con la transcripción debajo, como un chat de clientes).
    const stored = heard?.stored
    voice = stored ? { type: 'voice', url: stored.url, mime: stored.mime, size: stored.size } : null
    // versión AAC para Safari/iOS (la hace el servicio `media`; la Bandeja la encuentra por nombre).
    if (voice) await enqueueVoicePlayback(deps, job.tenantId, voice.url)
    if (!transcript) {
      await recordIn(deps, {
        tenantId: job.tenantId,
        chat,
        member,
        messageId: job.messageId,
        text: null,
        status: 'error',
        reason: 'voice_unheard',
        attachment: voice,
      })
      await replyInChat(deps, channel, {
        tenantId: job.tenantId,
        chat,
        to: job.replyTo,
        text: 'No pude entender la nota de voz. ¿Me lo escribes o la grabas de nuevo?',
        quote: quoteOf(job),
        member,
      })
      return
    }
    job = { ...job, type: 'text', text: transcript }
  }
  // «ayuda», «menú», «qué puedes hacer»: respuesta fija según su nivel, sin IA (help.ts).
  if (!media && isHelpRequest(job.text)) {
    noteStep('copilot_help', 'ok')
    await answerHelp(deps, channel, { chat, member, job })
    return
  }
  // nota de voz LARGA → resumen y pendientes arriba de la respuesta, en el MISMO mensaje.
  const lead: VoiceLead | null =
    seconds !== null
      ? await startVoiceLead(deps, { tenantId: job.tenantId, transcript: job.text, seconds })
      : null
  try {
    await runCopilotTurn(deps, { channel, chat, member, job, media, attachment: voice, lead })
    // El turno no escribió texto (p. ej. solo fotos): el resumen sale solo, una vez.
    const pending = await takeVoiceLead(lead)
    if (pending) {
      await replyInChat(deps, channel, {
        tenantId: job.tenantId,
        chat,
        to: job.replyTo,
        text: pending,
        quote: quoteOf(job),
        member,
      })
    }
  } catch (err) {
    // Inesperado: mensaje genérico con referencia + registro completo (errors.ts).
    const text = await reportFailure(deps, job.tenantId, describeError(err), { stage: 'turn' }, err)
    await replyInChat(deps, channel, {
      tenantId: job.tenantId,
      chat,
      to: job.replyTo,
      text,
      quote: quoteOf(job),
      member,
    })
  }
}
