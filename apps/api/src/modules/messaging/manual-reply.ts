import type { ChannelType } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { conversations, leads, messages, users } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { leadWhatsappAddress } from '../../integrations/whatsapp/identity'
import { REOPEN_TEMPLATE_NAME } from '../../integrations/whatsapp/template-specs'
import { sendGroupReply } from '../inbox-groups/reply'
import { deliverAttachment, replyRefOf } from '../inbox-messages/outbound-media'
import { resolveChannel } from '../whatsapp/channels'
import { lastInboundAt, messagingWindow, windowClosedText } from './channel-window'
import { conversationWindow } from './conversation-window'
import { markDelivery, sendTextReliable } from './outbound'
import { warnManualReplyLinks } from './property-availability'
import { botCtx, insertMessage, tenantInfo } from './store'

/*
 * Envío de la respuesta HUMANA (`message.outbound_requested`, la emite la API al guardar).
 *  - WhatsApp: sale por la vía ACTIVA del número por el que escribió el cliente
 *    (`last_inbound_channel_id` → su número), no por "el predeterminado"; marca `channel_id` en el
 *    mensaje. Vuelve a validar la ventana al enviar (`conversation-window.ts`): la reapertura
 *    (`reopen`) ya la validó la API; un texto normal fuera de ventana queda `failed` con nota.
 *  - Instagram/Messenger: ventana de Meta (RESPONSE / HUMAN_AGENT 7 días / cerrada).
 * Nunca se pierde en silencio: lo no enviado queda `failed` con una nota en la conversación.
 */

type Deps = Pick<AppDeps, 'data' | 'logger' | 'integrations' | 'env' | 'cipher'>
type LeadRow = typeof leads.$inferSelect
type MessageRow = typeof messages.$inferSelect
type ConversationRow = typeof conversations.$inferSelect

export interface ManualReplyEvent {
  conversationId: string
  messageId: string
  reopen?: 'template' | 'text'
}

const noteFor = (deps: Deps, tenantId: string, msg: MessageRow, leadId: string) => (text: string) =>
  deps.data.withTenant(botCtx(tenantId), (tx) =>
    insertMessage(tx, {
      tenantId,
      conversationId: msg.conversationId,
      leadId,
      role: 'system',
      content: `⚠️ Mensaje no entregado. ${text}`,
    }),
  )

export async function sendManualReply(deps: Deps, tenantId: string, p: ManualReplyEvent) {
  const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [msg] = await tx.select().from(messages).where(eq(messages.id, p.messageId))
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, p.conversationId))
    const [lead] = conv?.leadId
      ? await tx.select().from(leads).where(eq(leads.id, conv.leadId))
      : []
    return { msg, conv, lead }
  })
  if (!ctx.msg || !ctx.conv || ctx.msg.deliveryStatus === 'sent') return
  // respuesta a un GRUPO: por la línea del grupo (`inbox-groups/reply.ts`).
  if (ctx.conv.groupId) {
    await sendGroupReply(deps, tenantId, ctx.conv, ctx.msg)
    return
  }
  if (!ctx.lead) return
  if (ctx.lead.channel === 'instagram' || ctx.lead.channel === 'messenger') {
    await sendManualReplyMeta(deps, tenantId, ctx.lead, ctx.msg)
    return
  }
  await sendWhatsappReply(deps, tenantId, ctx.conv, ctx.lead, ctx.msg, p.reopen)
}

async function sendWhatsappReply(
  deps: Deps,
  tenantId: string,
  conv: ConversationRow,
  lead: LeadRow,
  msg: MessageRow,
  reopen: ManualReplyEvent['reopen'],
) {
  const note = noteFor(deps, tenantId, msg, lead.id)
  const channel = await resolveChannel(deps, tenantId, {
    channelId: conv.lastInboundChannelId ?? msg.channelId,
    channelType: 'whatsapp',
  })
  // con el número oculto se le escribe a su LID/BSUID (Evolution/Meta lo aceptan).
  const to = leadWhatsappAddress(lead)
  if (!channel || !to) {
    await markDelivery(deps, msg.id, 'failed')
    if (!channel) await note('No hay un número de WhatsApp conectado para enviarlo.')
    return
  }
  if (!reopen) {
    const w = conversationWindow(
      {
        channel: 'whatsapp',
        provider: channel.row.provider,
        lastInboundAt: conv.lastInboundAt,
        lastInboundProvider: conv.lastInboundProvider,
        // La reapertura de ESTE mensaje no cuenta como "ya enviada".
        reopenSentAt: null,
        // chat nuevo abierto por un asesor (la API ya aplicó su tope sin respuesta).
        humanStarted: conv.openedBy !== null,
      },
      deps.integrations.clock.now(),
    )
    if (w.action !== 'reply' && w.action !== 'reopen_text') {
      await markDelivery(deps, msg.id, 'failed', null, channel.row.id)
      await note(
        'Pasaron más de 24 h desde el último mensaje del cliente: usa la plantilla de reapertura.',
      )
      return
    }
  }
  if (reopen === 'template') {
    await sendReopen(deps, tenantId, channel, { lead, msg, to, note })
    return
  }
  // cita y adjunto (foto, video, documento, audio o nota de voz).
  const replyTo = await replyRefOf(deps, tenantId, msg)
  const now = deps.integrations.clock.now()
  if (msg.media) {
    await deliverAttachment(deps, channel, { msg, to, now, note, opts: { replyTo } })
    return
  }
  // El asesor es humano, no se bloquea; solo advertencia si enlaza algo no disponible.
  await warnManualReplyLinks(deps, {
    tenantId,
    leadId: lead.id,
    phone: to,
    messageId: msg.id,
    text: msg.content,
  })
  const res = await sendTextReliable(deps, channel, {
    tenantId,
    leadId: lead.id,
    phone: to,
    to,
    text: msg.content,
    messageRowId: msg.id,
    ...(replyTo ? { opts: { replyTo } } : {}),
  })
  await markDelivery(
    deps,
    msg.id,
    res.ok ? 'sent' : res.queued ? 'pending' : 'failed',
    res.messageId,
    channel.row.id,
  )
}

/** `retomar_conversacion` (Meta/Twilio: plantilla aprobada; Evolution: su texto equivalente). */
async function sendReopen(
  deps: Deps,
  tenantId: string,
  channel: NonNullable<Awaited<ReturnType<typeof resolveChannel>>>,
  a: { lead: LeadRow; msg: MessageRow; to: string; note: (t: string) => Promise<unknown> },
) {
  const names = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const info = await tenantInfo(tx, tenantId)
    const [u] = a.msg.senderUserId
      ? await tx
          .select({ name: users.fullName })
          .from(users)
          .where(eq(users.id, a.msg.senderUserId))
      : []
    return { tenant: info?.name ?? '', advisor: u?.name ?? '' }
  })
  const first = (s: string | null) => s?.trim().split(/\s+/)[0] ?? ''
  try {
    const res = await channel.provider.sendTemplate(a.to, {
      name: REOPEN_TEMPLATE_NAME,
      params: [first(a.lead.name) || 'de nuevo', first(names.advisor) || 'tu asesor', names.tenant],
      fallbackText: a.msg.content,
    })
    await markDelivery(deps, a.msg.id, 'sent', res.messageId, channel.row.id)
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), tenantId }, 'reapertura no enviada')
    await markDelivery(deps, a.msg.id, 'failed', null, channel.row.id)
    await a.note(
      'La plantilla de reapertura no se pudo enviar (revisa que esté aprobada en Conectores › Canales).',
    )
  }
}

async function sendManualReplyMeta(deps: Deps, tenantId: string, lead: LeadRow, msg: MessageRow) {
  const now = deps.integrations.clock.now()
  const lastIn = await deps.data.withTenant(botCtx(tenantId), (tx) => lastInboundAt(tx, lead.id))
  const state = messagingWindow(lastIn, now)
  const note = noteFor(deps, tenantId, msg, lead.id)
  if (state === 'closed' || !lead.channelUserId) {
    await markDelivery(deps, msg.id, 'failed')
    await note(windowClosedText(lead.channel, 'closed', true))
    return
  }
  const channel = await resolveChannel(deps, tenantId, {
    channelId: lead.contactChannelId,
    channelType: lead.channel as ChannelType,
  })
  if (!channel) {
    await markDelivery(deps, msg.id, 'failed')
    await note('El canal por el que escribió el cliente no está conectado.')
    return
  }
  const replyTo = await replyRefOf(deps, tenantId, msg)
  const opts = { ...(state === 'human_agent' ? { humanAgent: true } : {}), replyTo }
  if (msg.media) {
    await deliverAttachment(deps, channel, {
      msg,
      to: lead.channelUserId,
      now,
      note,
      opts,
    })
    return
  }
  const res = await sendTextReliable(deps, channel, {
    tenantId,
    leadId: lead.id,
    phone: lead.channelUserId,
    to: lead.channelUserId,
    text: msg.content,
    messageRowId: msg.id,
    opts,
  })
  await markDelivery(
    deps,
    msg.id,
    res.ok ? 'sent' : res.queued ? 'pending' : 'failed',
    res.messageId,
    channel.row.id,
  )
  if (!res.ok && res.code === 'outside_window') {
    await note(windowClosedText(lead.channel, state, true))
  }
}
