import type { ChannelType } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { leads, notificationLogs } from '../../db/schema'
import { escapeHtml } from '../../integrations/email/templates'
import { errorMessage } from '../../integrations/http'
import { ProviderError, type TemplateMessage } from '../../integrations/whatsapp'
import { type ContactIdentity, contactHashKeys } from '../data-rights/contact-hash'
import { hasRevokedConsent } from '../data-rights/exclusion'
import { type ResolvedChannel, resolveChannel } from '../whatsapp/channels'
import { recordAutomaticNotice } from './automatic-notice'
import {
  hasMessagingWindow,
  lastInboundAt,
  messagingWindow,
  windowClosedText,
} from './channel-window'
import { activeConversation, botCtx, insertMessage, staffRecipient, tenantInfo } from './store'
import { notifyTeam } from './team-notice'

/*
 * Notificaciones a asesores, administradores, propietarios y clientes.
 *  1. WhatsApp por el canal del tenant (plantilla en Meta/Twilio; texto en Evolution).
 *  2. Si no hay canal conectado o el envío falla y el destinatario tiene correo → correo SMTP.
 * Cada intento queda en `notification_logs` (canal, plantilla, estado, error).
 *
 * Clientes de Instagram/Messenger (`recipient.lead` con ese canal): el aviso sale por SU canal
 * (la cuenta/página por la que escribió, nunca por WhatsApp aunque haya dado su teléfono) y
 * solo dentro de la ventana de 24 h (los avisos automáticos no pueden usar HUMAN_AGENT). Fuera de
 * ventana o sin canal: queda `failed` en `notification_logs`, una nota de sistema en la
 * conversación y un aviso al asesor para que lo contacte por otro medio (nunca silencio); y, si
 * el cliente tiene correo, el correo de respaldo de siempre.
 */

export type NotifierDeps = Pick<
  AppDeps,
  'data' | 'logger' | 'integrations' | 'env' | 'cipher' | 'email'
>

const LOG_CHANNEL = {
  evolution: 'evolution_whatsapp',
  meta: 'meta_whatsapp',
  twilio: 'twilio_whatsapp',
  instagram: 'instagram',
  messenger: 'messenger',
} as const
type LogChannel = (typeof LOG_CHANNEL)[keyof typeof LOG_CHANNEL] | 'email'

/** Lead destinatario: por su canal de atención (Instagram/Messenger) en vez de su teléfono. */
export interface LeadChannelRef {
  id: string
  channel: ChannelType | string
  channelUserId: string | null
  contactChannelId: string | null
}

export interface Recipient {
  phone: string | null
  name: string
  email?: string | null
  type: 'client' | 'agent' | 'admin'
  /** Cliente (lead): si su canal es Instagram/Messenger, el aviso va por ese canal. */
  lead?: LeadChannelRef | null
}

export interface NotifyInput {
  tenantId: string
  recipient: Recipient
  /** Plantilla (mensajes iniciados por el negocio) o texto libre (respuestas en ventana 24 h). */
  template?: TemplateMessage
  text?: string
  related?: {
    type: 'appointment' | 'escalation' | 'reminder' | 'availability_inquiry' | 'property'
    id: string
  } | null
  channel?: ResolvedChannel | null
  /** Asunto del correo de respaldo (sin él no se usa correo). */
  emailSubject?: string
  /**
   * aviso PERSONAL («se te asignó…»): va a esa persona aunque la inmobiliaria tenga destinos
   * del equipo (grupo). Sin esto, los avisos internos van a los destinos del equipo si los hay.
   */
  personal?: boolean
  /**
   * nombre con el que queda en `notification_logs` un aviso de TEXTO (sin plantilla) para
   * poder usar `alreadyNotified` y no repetirlo si el evento se reintenta.
   */
  logName?: string
}

export interface NotifyResult {
  whatsapp: boolean
  email: boolean
  messageId: string | null
  /** Cliente de Instagram/Messenger: entregado por su canal. */
  channel?: boolean
}

async function writeLog(
  deps: NotifierDeps,
  input: NotifyInput,
  channel: LogChannel,
  status: 'sent' | 'failed',
  extra: { error?: string; messageId?: string | null },
) {
  try {
    await deps.data.withSystem((tx) =>
      tx.insert(notificationLogs).values({
        tenantId: input.tenantId,
        channel,
        templateName: input.template?.name ?? input.logName ?? null,
        recipientPhone: input.recipient.phone,
        recipientName: input.recipient.name,
        recipientType: input.recipient.type,
        relatedType: input.related?.type ?? null,
        relatedId: input.related?.id ?? null,
        status,
        errorMessage: extra.error ?? null,
        metaMessageId: extra.messageId ?? null,
      }),
    )
  } catch (err) {
    deps.logger.warn({ err }, 'no se pudo registrar la notificación')
  }
}

/** ¿Ya se envió esta plantilla a este teléfono para el recurso? (idempotencia). */
export async function alreadyNotified(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  relatedId: string,
  templateName: string,
  phone: string | null,
): Promise<boolean> {
  const rows = await deps.data.withSystem((tx) =>
    tx
      .select({ id: notificationLogs.id, phone: notificationLogs.recipientPhone })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.tenantId, tenantId),
          eq(notificationLogs.relatedId, relatedId),
          eq(notificationLogs.templateName, templateName),
          eq(notificationLogs.status, 'sent'),
        ),
      ),
  )
  return rows.some((r) => phone === null || r.phone === phone)
}

/**
 * Aviso a un cliente de Instagram/Messenger por su canal (solo dentro de la ventana de 24 h).
 * `false` = no se pudo (fuera de ventana, sin canal o error): ya quedó registrado y avisado.
 */
async function notifyLeadChannel(
  deps: NotifierDeps,
  input: NotifyInput,
  lead: LeadChannelRef,
  body: string,
): Promise<{ ok: boolean; messageId: string | null }> {
  const logChannel: LogChannel = lead.channel === 'messenger' ? 'messenger' : 'instagram'
  const now = deps.integrations.clock.now()
  const lastIn = await deps.data.withTenant(botCtx(input.tenantId), (tx) =>
    lastInboundAt(tx, lead.id),
  )
  const state = messagingWindow(lastIn, now)
  let reason: string | null = null
  if (state !== 'open') reason = windowClosedText(lead.channel, state, false)
  const channel =
    reason || !lead.channelUserId
      ? null
      : await resolveChannel(deps, input.tenantId, {
          channelId: lead.contactChannelId,
          channelType: lead.channel as ChannelType,
        })
  if (!reason && !channel) reason = 'El canal por el que escribió el cliente no está conectado.'
  if (!reason && channel && lead.channelUserId) {
    try {
      const res = await channel.provider.sendText(lead.channelUserId, body)
      await writeLog(deps, input, logChannel, 'sent', { messageId: res.messageId })
      return { ok: true, messageId: res.messageId }
    } catch (err) {
      reason =
        err instanceof ProviderError && err.code === 'outside_window'
          ? windowClosedText(lead.channel, 'human_agent', false)
          : `Falló el envío: ${errorMessage(err)}`
    }
  }
  await writeLog(deps, input, logChannel, 'failed', { error: reason ?? 'no enviado' })
  await reportUndelivered(deps, input, lead, body, reason ?? 'no enviado')
  return { ok: false, messageId: null }
}

/** Nota en la conversación + aviso al asesor del lead (WhatsApp o correo). Nunca lanza. */
async function reportUndelivered(
  deps: NotifierDeps,
  input: NotifyInput,
  lead: LeadChannelRef,
  body: string,
  reason: string,
) {
  try {
    const ctx = await deps.data.withTenant(botCtx(input.tenantId), async (tx) => {
      const conv = await activeConversation(tx, input.tenantId, lead.id)
      await insertMessage(tx, {
        tenantId: input.tenantId,
        conversationId: conv.id,
        leadId: lead.id,
        role: 'system',
        content: `⚠️ Aviso no entregado al cliente. ${reason}\n\n${body.slice(0, 600)}`,
      })
      const info = await tenantInfo(tx, input.tenantId)
      const [row] = await tx
        .select({ assignedTo: leads.assignedTo })
        .from(leads)
        .where(eq(leads.id, lead.id))
      return {
        staff: await staffRecipient(tx, input.tenantId, row?.assignedTo, info?.settings),
      }
    })
    if (ctx.staff) {
      await notify(deps, {
        tenantId: input.tenantId,
        recipient: {
          phone: ctx.staff.phone,
          name: ctx.staff.name,
          email: ctx.staff.email,
          type: ctx.staff.type,
        },
        text: `⚠️ No se pudo avisar a ${input.recipient.name} por ${
          lead.channel === 'messenger' ? 'Messenger' : 'Instagram'
        }. ${reason}\n\nMensaje:\n${body.slice(0, 600)}`,
        related: input.related ?? null,
        emailSubject: `Aviso no entregado a ${input.recipient.name}`,
      })
    }
  } catch (err) {
    deps.logger.warn({ err }, 'no se pudo reportar el aviso no entregado')
  }
}

/** el cliente revocó la autorización o se suprimieron sus datos → no se le escribe. */
async function clientRevoked(deps: NotifierDeps, input: NotifyInput): Promise<boolean> {
  if (input.recipient.type !== 'client') return false
  const ids: ContactIdentity[] = []
  const l = input.recipient.lead
  if (l?.channelUserId && l.channel !== 'whatsapp') {
    ids.push({ channel: l.channel as ChannelType, id: l.channelUserId })
  }
  if (input.recipient.phone) ids.push({ channel: 'whatsapp', id: input.recipient.phone })
  const keys = contactHashKeys(deps.env)
  return deps.data.withSystem((tx) => hasRevokedConsent(tx, input.tenantId, ids, keys))
}

/**
 * Las horas en español terminan en «a. m.»/«p. m.»: si la frase pone su punto final después,
 * queda «8:00 a. m..». Se deja un solo punto en todo aviso (plantillas fijas y editables).
 */
export const tidyNoticeText = (text: string) => text.replace(/([ap])\. m\.\./g, '$1. m.')

export async function notify(deps: NotifierDeps, input: NotifyInput): Promise<NotifyResult> {
  const body = tidyNoticeText(input.template?.fallbackText ?? input.text ?? '')
  const result: NotifyResult = { whatsapp: false, email: false, messageId: null }
  if (await clientRevoked(deps, input)) {
    deps.logger.info(
      { tenantId: input.tenantId },
      'aviso al cliente omitido: revocó la autorización',
    )
    return result
  }
  // avisos internos → destinos del equipo (p. ej. el grupo de WhatsApp) si los configuró.
  const team = await notifyTeam(deps, input, body)
  if (team) return team
  const lead = input.recipient.lead
  if (lead && hasMessagingWindow(lead.channel)) {
    const r = await notifyLeadChannel(deps, input, lead, body)
    // `whatsapp` = entregado por el canal de mensajería del cliente (los llamadores lo usan así).
    result.whatsapp = r.ok
    result.channel = r.ok
    result.messageId = r.messageId
  } else if (input.recipient.phone) {
    const channel =
      input.channel !== undefined ? input.channel : await resolveChannel(deps, input.tenantId)
    if (channel) {
      const logChannel = LOG_CHANNEL[channel.row.provider as keyof typeof LOG_CHANNEL]
      try {
        const res = input.template
          ? await channel.provider.sendTemplate(input.recipient.phone, input.template)
          : await channel.provider.sendText(input.recipient.phone, body)
        result.whatsapp = true
        result.messageId = res.messageId
        await writeLog(deps, input, logChannel, 'sent', { messageId: res.messageId })
      } catch (err) {
        await writeLog(deps, input, logChannel, 'failed', { error: errorMessage(err) })
      }
    }
  }
  // lo entregado al cliente queda también en su chat (y en la memoria del Empleado IA).
  if (
    input.recipient.type === 'client' &&
    input.recipient.lead?.id &&
    (result.whatsapp || result.channel)
  ) {
    await recordAutomaticNotice(deps, {
      tenantId: input.tenantId,
      leadId: input.recipient.lead.id,
      text: body,
      providerMessageId: result.messageId,
      notice: input.template?.name ?? input.logName ?? null,
    })
  }
  if (
    !result.whatsapp &&
    !result.channel &&
    input.recipient.email &&
    input.emailSubject &&
    deps.email.configured
  ) {
    const html = `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${escapeHtml(
      body,
    )
      .replaceAll('*', '')
      .replaceAll('\n', '<br>')}</div>`
    const sent = await deps.email.send({
      to: input.recipient.email,
      subject: input.emailSubject,
      html,
      text: body.replaceAll('*', ''),
    })
    result.email = sent.sent
    await writeLog(
      deps,
      input,
      'email',
      sent.sent ? 'sent' : 'failed',
      sent.sent ? { messageId: sent.messageId } : { error: sent.error ?? sent.reason },
    )
  }
  return result
}
