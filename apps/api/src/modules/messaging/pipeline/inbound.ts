import { type ChannelType, maskPhone } from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import { conversationContext, messages } from '../../../db/schema'
import { JOB_NAMES } from '../../../integrations/runtime'
import { parseOwnerReply } from '../../../integrations/whatsapp'
import { planLimitsEnabled } from '../../billing/guard'
import { handleCopilot } from '../../copilot/handler'
import { handleCopilotReaction } from '../../copilot/reaction'
import { requestContactAvatar } from '../../inbox/avatar'
import { keepGroupMessage } from '../../inbox-groups/store'
import { enqueueMessageMedia, inboundMedia, inboundRichColumns } from '../../inbox-messages/inbound'
import { instagramUpdate } from '../../inbox-messages/instagram-updates'
import { watchPresenceInBackground } from '../../inbox-messages/presence'
import { applyMessageUpdates } from '../../inbox-messages/updates'
import { resolveChannel } from '../../whatsapp/channels'
import {
  duplicateByNumber,
  inboundRouteOf,
  isOldHistory,
  testModeHolds,
} from '../../whatsapp/numbers/inbound'
import { abuseGate, abuseResume, isAbusePause } from '../abuse'
import { handleBotCommand, isTeamCommand } from '../bot-commands'
import { handleDataRightsRequest, keepRevokedMessage } from '../data-rights/inbound'
import { firstEchoDelivery, handleEcho, handleWhatsappEcho } from '../echo'
import { resolveMenuReply } from '../menus/resolve'
import { notify } from '../notifier'
import { handleOwnerReply } from '../owner-replies'
import {
  botCtx,
  ensureContext,
  insertMessage,
  leadContactLabel,
  logStep,
  staffRecipient,
  tenantInfo,
  upsertLeadByChannel,
} from '../store'
import { upsertWhatsappLead } from '../whatsapp-lead'
import { handleAutomationReplies } from './attendance-reply'
import { contactChat } from './contact-chat'
import { deliverText } from './delivery'
import { baseText, firstContactProfile, firstDelivery, isExcluded } from './inbound-media'
import { CANNED } from './media-text'
import { type MediaResult, processMedia } from './media-understanding'
import {
  createdAtOf,
  type InboundJob,
  jobIdentity,
  type PipelineDeps,
  type ReplyJob,
  replyKey,
} from './shared'
import { markInboundDone, replyWindow } from './wait'

// Trabajo 1 (`whatsapp-inbound`): un mensaje entrante normalizado → lead, conversación y mensaje
// del usuario → respuesta programada (ver la cabecera de index.ts).

/**
 * Trabajo 1: procesa un mensaje entrante normalizado. al terminar (bien, descartado o con
 * error) marca su `inbound_dedup.done_at`, que la ventana del turno espera si era un adjunto.
 */
export async function processInbound(deps: PipelineDeps, job: InboundJob): Promise<void> {
  try {
    await inbound(deps, job)
  } finally {
    await markInboundDone(deps, job)
  }
}

async function inbound(deps: PipelineDeps, job: InboundJob): Promise<void> {
  const { tenantId } = job
  // B4: en un grupo, `from` es el celular de CADA participante (también de quien no es del
  // equipo): el monitor solo guarda su versión enmascarada. En un chat 1:1 se guarda completo
  // porque el monitor lo usa para enlazar el paso con el lead.
  const base = {
    tenantId,
    phone: job.isGroup ? maskPhone(job.from) : job.from,
    whatsappMsgId: job.messageId,
  }
  await logStep(deps, {
    ...base,
    step: 'received',
    status: 'ok',
    details: { type: job.type, provider: job.provider },
  })
  const channelType: ChannelType = job.channelType ?? 'whatsapp'
  const channel = await resolveChannel(deps, tenantId, { channelId: job.channelId, channelType })

  // reacción de WhatsApp en un chat del copiloto: 👍/👎 sobre su resumen = SÍ/NO, sin IA.
  if (job.type === 'reaction' && channelType === 'whatsapp') {
    if (await handleCopilotReaction(deps, channel, job)) return
  }
  // Instagram/Messenger: reacciones (❤️) y mensajes anulados se reflejan en la burbuja;
  // no son preguntas: no pasan por la IA.
  const update = instagramUpdate(job)
  if (update) await applyMessageUpdates(deps, tenantId, [update])
  if (job.type === 'reaction' || job.deleted) {
    await logStep(deps, {
      ...base,
      step: 'received',
      status: 'skipped',
      details: { reason: 'reaction', action: job.reaction?.action, emoji: job.reaction?.emoji },
    })
    return
  }
  // Instagram/Messenger `is_echo`: lo envió la cuenta (el asistente o una persona desde la app).
  if (job.fromMe && channelType !== 'whatsapp') {
    if (!(await firstEchoDelivery(deps, job))) return
    await handleEcho(deps, channel, job)
    return
  }

  // todo mensaje de un grupo queda visible en la Bandeja (sin IA, sin lead; interruptor
  // por inmobiliaria). Va antes del copiloto y no lo cambia (modules/inbox-groups/store.ts).
  if (job.isGroup) await keepGroupMessage(deps, channel, job)

  // copiloto del equipo (grupo o celular registrado): ANTES de descartar grupos y de crear
  // leads; nunca crea lead ni chat (modules/copilot/handler.ts).
  if (await handleCopilot(deps, channel, job)) return

  if (job.fromMe) {
    if (isTeamCommand(job.text)) {
      await handleBotCommand(deps, channel, {
        tenantId,
        phone: job.from,
        replyTo: job.replyTo,
        text: job.text,
        messageId: job.messageId,
      })
      return
    }
    // lo que se responde desde el celular (QR) pausa al asistente en ese chat.
    const wa = job.isGroup ? null : await inboundRouteOf(deps, tenantId, job.channelId)
    if (wa && !isOldHistory(wa, new Date(job.timestamp)) && (await firstEchoDelivery(deps, job))) {
      await handleWhatsappEcho(deps, channel, job)
      return
    }
    await logStep(deps, {
      ...base,
      step: 'received',
      status: 'skipped',
      details: { reason: 'from_me' },
    })
    return
  }
  if (job.isGroup) {
    await logStep(deps, {
      ...base,
      step: 'received',
      status: 'skipped',
      details: { reason: 'group' },
    })
    return
  }
  if (!(await firstDelivery(deps, job))) {
    await logStep(deps, {
      ...base,
      step: 'dedup_check',
      status: 'skipped',
      details: { duplicate: true },
    })
    return
  }
  // bandeja de la vía de entrada (historial viejo, mismo mensaje por dos vías, modo prueba).
  const wa = channelType === 'whatsapp' ? await inboundRouteOf(deps, tenantId, job.channelId) : null
  if (wa && isOldHistory(wa, new Date(job.timestamp))) {
    await logStep(deps, {
      ...base,
      step: 'received',
      status: 'skipped',
      details: { reason: 'old_history' },
    })
    return
  }
  if (
    wa &&
    (await duplicateByNumber(deps, wa, {
      ...job,
      mime: job.mediaRef?.mimeType,
      timestamp: new Date(job.timestamp),
    }))
  ) {
    await logStep(deps, {
      ...base,
      step: 'dedup_check',
      status: 'skipped',
      details: { duplicate: true, reason: 'duplicate_route' },
    })
    return
  }
  const identity = channelType === 'whatsapp' ? jobIdentity(job) : undefined
  const blocked = await isExcluded(deps, tenantId, job.from, channelType, identity)
  // revocó la autorización → su mensaje queda para el equipo, sin IA ni respuesta.
  if (blocked === 'revoked') {
    await keepRevokedMessage(deps, job, channelType)
    return
  }
  if (blocked) {
    await logStep(deps, {
      ...base,
      step: 'spam_check',
      status: 'blocked',
      details: { reason: blocked },
    })
    return
  }
  if (job.type === 'unknown' && !job.text) {
    await logStep(deps, {
      ...base,
      step: 'received',
      status: 'skipped',
      details: { reason: 'unsupported_type' },
    })
    return
  }

  // Respuesta de propietario (botones Confirmar/Reprogramar/Ya no disponible o el mismo texto).
  // (Solo WhatsApp: a los propietarios se les escribe por su teléfono.)
  const ownerReply =
    channelType === 'whatsapp' ? parseOwnerReply(job.buttonPayload, job.text) : null
  if (ownerReply && channel) {
    const handled = await handleOwnerReply(deps, channel, {
      tenantId,
      phone: job.from,
      replyTo: job.replyTo,
      action: ownerReply.action,
      appointmentId: ownerReply.appointmentId,
      messageId: job.messageId,
    })
    if (handled) return
  }

  const media: MediaResult = channel
    ? await processMedia(deps, channel, job)
    : { text: baseText(job), url: null, failed: null }
  const content = media.text || (job.type === 'video' ? '[El usuario envió un video]' : '')
  if (!content && !media.failed) {
    await logStep(deps, {
      ...base,
      step: 'received',
      status: 'skipped',
      details: { reason: 'empty' },
    })
    return
  }

  const now = deps.integrations.clock.now()
  // Instagram/Messenger: el webhook no trae el nombre; se pide el perfil la primera vez.
  const profile =
    channelType !== 'whatsapp' && channel ? await firstContactProfile(deps, channel, job) : null
  const saved = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const info = await tenantInfo(tx, tenantId)
    const planLimits = { planLimits: planLimitsEnabled(deps.env) }
    const { lead, promoted } =
      channelType === 'whatsapp'
        ? await upsertWhatsappLead(
            tx,
            tenantId,
            {
              identity: identity ?? jobIdentity(job),
              name: job.senderName,
              handle: job.senderHandle,
            },
            planLimits,
          )
        : await upsertLeadByChannel(
            tx,
            tenantId,
            {
              channel: channelType,
              userId: job.from,
              channelId: job.channelId,
              name: job.senderName ?? profile?.name ?? null,
              handle: job.senderHandle ?? profile?.handle ?? null,
            },
            planLimits,
          )
    const conv = await contactChat(tx, tenantId, lead.id, promoted)
    const [prevUser] = await tx
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(and(eq(messages.conversationId, conv.id), eq(messages.role, 'user')))
      .orderBy(desc(messages.createdAt))
      .limit(1)
    const rich = await inboundRichColumns(
      tx,
      conv.id,
      job,
      inboundMedia(job, media.stored ?? null, media.transcript ?? null, media.aiSummary ?? null),
    )
    // ¿eligió una opción de un menú vigente? (botón/fila, número, emoji o texto; menus/).
    const choice = job.mediaRef
      ? null
      : await resolveMenuReply(tx, {
          conversationId: conv.id,
          text: content,
          buttonPayload: job.buttonPayload,
          quotedId: job.quotedId ?? null,
          now,
        })
    const msg = await insertMessage(tx, {
      extra: choice ? { ...rich, details: { ...(rich.details ?? {}), choice } } : rich,
      tenantId,
      conversationId: conv.id,
      leadId: lead.id,
      role: 'user',
      // Lo que escribió el cliente («3», «la 2», el título del botón); la opción va en `choice`.
      content: content || `[${job.type === 'audio' ? 'Audio' : 'Imagen'} no procesado]`,
      whatsappMessageId: job.messageId || null,
      mediaUrl: media.url,
      mediaType: job.mediaRef ? job.type : null,
      // vía por la que entró (bandeja, ventana de 24 h por proveedor).
      channelId: wa ? wa.route.id : channel?.row.id === job.channelId ? job.channelId : null,
    })
    const prevUserAt = prevUser?.createdAt ?? null
    return { info, lead, conv, msg, media: rich.media, prevUserAt, choice }
  })
  await logStep(deps, { ...base, leadId: saved.lead.id, step: 'log_user_msg', status: 'ok' })
  await enqueueMessageMedia(deps.integrations.queue, tenantId, saved.msg.id, saved.media)
  // foto de perfil (QR, Instagram y Messenger la dan): en segundo plano si falta o
  // tiene más de 3 días.
  if (
    (channelType === 'whatsapp' && channel?.row.provider === 'evolution') ||
    channelType === 'instagram' ||
    channelType === 'messenger'
  ) {
    await requestContactAvatar(deps, tenantId, saved.lead.id)
  }
  // el «escribiendo…» del cliente llega solo de los contactos suscritos (QR): se suscribe
  // con cada mensaje (limitado a uno por minuto por chat), sin esperar a que alguien abra el chat.
  if (channelType === 'whatsapp' && channel?.row.provider === 'evolution') {
    watchPresenceInBackground(deps, tenantId, saved.conv.id)
  }

  const botEnabled = saved.info?.settings.bot_enabled ?? true
  // "no autorizo", "borren mis datos"… se tramita ANTES de la IA (y aunque falte el canal).
  const rights = await handleDataRightsRequest(deps, channel, {
    job,
    channelType,
    lead: saved.lead,
    conv: saved.conv,
    messageId: saved.msg.id,
    content,
    tenantName: saved.info?.name ?? 'La inmobiliaria',
    botEnabled,
  })
  if (rights) return

  // respuesta a la confirmación de la cita o a la encuesta; la IA responde igual.
  await handleAutomationReplies(deps, {
    choice: saved.choice,
    tenantId,
    leadId: saved.lead.id,
    phone: job.from,
    buttonPayload: job.buttonPayload,
    text: content,
    now,
  })

  // modo prueba del número: el mensaje queda en la bandeja, sin respuesta automática.
  if (testModeHolds(wa, job.from)) {
    await logStep(deps, {
      ...base,
      leadId: saved.lead.id,
      step: 'agent_done',
      status: 'skipped',
      details: { reason: 'test_mode' },
    })
    return
  }

  if (!channel) {
    await logStep(deps, {
      ...base,
      leadId: saved.lead.id,
      step: 'send_whatsapp',
      status: 'error',
      details: { reason: 'channel_not_connected' },
    })
    return
  }
  if (!botEnabled) {
    await logStep(deps, {
      ...base,
      leadId: saved.lead.id,
      step: 'agent_done',
      status: 'skipped',
      details: { reason: 'bot_disabled' },
    })
    return
  }
  // antiabuso (ráfagas, repetidos, sin sentido, otro bot, topes de costo) ANTES de la IA.
  const abuseInput = {
    tenantId,
    conv: saved.conv,
    lead: saved.lead,
    message: saved.msg,
    phone: job.from,
    whatsappMsgId: job.messageId,
  }
  const resumed = saved.conv.botPaused && (await abuseResume(deps, abuseInput))
  if (saved.conv.botPaused && !resumed) {
    await logStep(deps, {
      ...base,
      leadId: saved.lead.id,
      step: 'agent_done',
      status: 'skipped',
      details: { reason: 'bot_paused' },
    })
    // Aviso al asesor (máximo uno cada 10 min por conversación). En una pausa del antiabuso no:
    // ya hay nota interna y escalación, y un bot lo inundaría de avisos.
    const recent = saved.prevUserAt && now.getTime() - saved.prevUserAt.getTime() < 10 * 60_000
    if (!recent && !isAbusePause(saved.conv.botPausedReason)) {
      const staff = await deps.data.withTenant(botCtx(tenantId), (tx) =>
        staffRecipient(tx, tenantId, saved.lead.assignedTo, saved.info?.settings),
      )
      if (staff) {
        const who = leadContactLabel(saved.lead)
        await notify(deps, {
          tenantId,
          // Al equipo siempre por WhatsApp (o correo): el canal de Instagram/Messenger solo
          // puede escribirle al cliente.
          ...(channelType === 'whatsapp' ? { channel } : {}),
          recipient: { phone: staff.phone, name: staff.name, email: staff.email, type: staff.type },
          text: `💬 ${saved.lead.name ?? 'Un cliente'} (${who}) escribió y el Empleado IA está en pausa:\n"${content.slice(0, 300)}"`,
          emailSubject: `Nuevo mensaje de ${saved.lead.name ?? who} (Empleado IA en pausa)`,
        })
      }
    }
    return
  }

  if (!resumed && (await abuseGate(deps, abuseInput))) return

  // Mención en una historia: queda registrada para el equipo, sin respuesta automática
  // (no es una pregunta y un agradecimiento automático puede sonar a spam).
  if (job.type === 'story_mention') {
    await logStep(deps, {
      ...base,
      leadId: saved.lead.id,
      step: 'agent_done',
      status: 'skipped',
      details: { reason: 'story_mention' },
    })
    await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      await ensureContext(tx, tenantId, saved.conv.id)
      await tx
        .update(conversationContext)
        .set({ lastProcessedAt: createdAtOf(saved.msg.id), updatedAt: now })
        .where(eq(conversationContext.conversationId, saved.conv.id))
    })
    return
  }

  if (job.type === 'video' || media.failed) {
    // respuesta honesta cuando no se pudo entender el adjunto (nunca silencio).
    const text = job.type === 'video' ? CANNED.video : CANNED[media.failed ?? 'image']
    await deliverText(deps, channel, {
      tenantId,
      leadId: saved.lead.id,
      conversationId: saved.conv.id,
      phone: job.from,
      to: job.replyTo,
      text,
    })
    await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      await ensureContext(tx, tenantId, saved.conv.id)
      await tx
        .update(conversationContext)
        .set({ lastProcessedAt: createdAtOf(saved.msg.id), updatedAt: now })
        .where(eq(conversationContext.conversationId, saved.conv.id))
    })
    return
  }

  // el turno se programa al mínimo de la ventana; él decide si espera más (ver wait.ts).
  const delay = (await replyWindow(deps, tenantId)).minSeconds
  const reply: ReplyJob = {
    tenantId,
    channelId: channel.row.id,
    conversationId: saved.conv.id,
    leadId: saved.lead.id,
    phone: job.from,
    replyTo: job.replyTo,
    ...(channelType !== 'whatsapp' ? { channelType } : {}),
  }
  await deps.integrations.queue.send(
    JOB_NAMES.reply,
    { ...reply },
    {
      startAfterSeconds: delay,
      singletonKey: replyKey(tenantId, job.from, channelType),
    },
  )
}
