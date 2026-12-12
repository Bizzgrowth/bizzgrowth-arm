import type { ChannelType, MessageMenu, OptionsMessage } from '@inmobiliaria/contracts'
import { notificationLogs } from '../../../db/schema'
import { errorMessage } from '../../../integrations/http'
import type { TemplateMessage } from '../../../integrations/whatsapp'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { loadMenusConfig } from '../menus/config'
import { deliverMenu } from '../menus/send'
import { markDelivery, sendTextReliable } from '../outbound'
import type { PipelineDeps } from '../pipeline/shared'
import { activeConversation, botCtx, insertMessage } from '../store'

/*
 * Envío de una automatización al cliente como MENSAJE DEL EMPLEADO IA: queda en su
 * chat (Bandeja) con `details.automation` (qué automatización lo escribió) y en
 * `notification_logs` como aviso al cliente (lo cuentan los topes contra spam de `proactiveBlock`
 * y `client-notice.ts`). Los menús (encuesta 1–5) salen por `deliverMenu` (botones/lista por
 * la API oficial, numerado por QR) y su respuesta se interpreta con el parseo de menús.
 * fuera de 24 h por la API oficial, la plantilla aprobada (`sendAutomationTemplate`) queda
 * igual en el chat: su texto con las variables y el menú de sus botones.
 */

export type ClientAutomationKind = 'cold_followup' | 'visit_survey'

export interface AutomationTarget {
  tenantId: string
  leadId: string
  channel: ResolvedChannel
  channelType: ChannelType
  /** Dirección del cliente en su canal (teléfono/LID por WhatsApp, IGSID/PSID). */
  address: string
}

export interface AutomationSendResult {
  ok: boolean
  messageId: string | null
}

async function logNotice(
  deps: PipelineDeps,
  t: AutomationTarget,
  kind: ClientAutomationKind,
  res: AutomationSendResult,
) {
  const LOG = { evolution: 'evolution_whatsapp', meta: 'meta_whatsapp', twilio: 'twilio_whatsapp' }
  const provider = t.channel.row.provider as keyof typeof LOG
  const channel =
    t.channelType === 'whatsapp' ? (LOG[provider] ?? 'evolution_whatsapp') : t.channelType
  try {
    await deps.data.withSystem((tx) =>
      tx.insert(notificationLogs).values({
        tenantId: t.tenantId,
        channel,
        templateName: `automatizacion_${kind}`,
        recipientPhone: t.channelType === 'whatsapp' ? t.address : null,
        recipientName: null,
        recipientType: 'client',
        relatedType: null,
        relatedId: null,
        status: res.ok ? 'sent' : 'failed',
        metaMessageId: res.messageId,
      }),
    )
  } catch (err) {
    deps.logger.warn({ err }, 'no se pudo registrar el aviso de la automatización')
  }
}

/** Texto libre del Empleado IA (seguimiento). */
export async function sendAutomationText(
  deps: PipelineDeps,
  t: AutomationTarget,
  kind: ClientAutomationKind,
  text: string,
): Promise<AutomationSendResult> {
  const row = await deps.data.withTenant(botCtx(t.tenantId), async (tx) => {
    const conv = await activeConversation(tx, t.tenantId, t.leadId)
    return insertMessage(tx, {
      tenantId: t.tenantId,
      conversationId: conv.id,
      leadId: t.leadId,
      role: 'assistant',
      content: text,
      deliveryStatus: 'pending',
      channelId: t.channel.row.id,
      extra: { kind: 'text', details: { automation: kind } },
    })
  })
  const sent = await sendTextReliable(deps, t.channel, {
    tenantId: t.tenantId,
    leadId: t.leadId,
    phone: t.address,
    to: t.address,
    text,
    messageRowId: row.id,
  })
  await markDelivery(
    deps,
    row.id,
    sent.ok ? 'sent' : sent.queued ? 'pending' : 'failed',
    sent.messageId,
  )
  const res = { ok: sent.ok || Boolean(sent.queued), messageId: sent.messageId }
  await logNotice(deps, t, kind, res)
  return res
}

/**
 * plantilla aprobada de Meta como mensaje del Empleado IA. En el chat queda el texto que ve
 * el cliente y, si tiene botones, su menú (la respuesta se resuelve como una elección).
 */
export async function sendAutomationTemplate(
  deps: PipelineDeps,
  t: AutomationTarget,
  kind: ClientAutomationKind,
  tpl: { message: TemplateMessage; text: string; menu: MessageMenu | null },
): Promise<AutomationSendResult> {
  const row = await deps.data.withTenant(botCtx(t.tenantId), async (tx) => {
    const conv = await activeConversation(tx, t.tenantId, t.leadId)
    return insertMessage(tx, {
      tenantId: t.tenantId,
      conversationId: conv.id,
      leadId: t.leadId,
      role: 'assistant',
      content: tpl.text,
      deliveryStatus: 'pending',
      channelId: t.channel.row.id,
      extra: {
        kind: 'text',
        details: {
          automation: kind,
          template: tpl.message.name,
          ...(tpl.menu ? { menu: tpl.menu } : {}),
        },
      },
    })
  })
  let res: AutomationSendResult
  try {
    const sent = await t.channel.provider.sendTemplate(t.address, tpl.message)
    res = { ok: true, messageId: sent.messageId }
  } catch (err) {
    deps.logger.warn(
      { err: errorMessage(err), tenantId: t.tenantId, template: tpl.message.name },
      'la plantilla de la automatización no salió',
    )
    res = { ok: false, messageId: null }
  }
  await markDelivery(deps, row.id, res.ok ? 'sent' : 'failed', res.messageId)
  await logNotice(deps, t, kind, res)
  return res
}

/** Mensaje con opciones del Empleado IA (encuesta). `expiresMinutes`: vigencia del menú. */
export async function sendAutomationMenu(
  deps: PipelineDeps,
  t: AutomationTarget,
  kind: ClientAutomationKind,
  menu: OptionsMessage,
  o: { intro: string; expiresMinutes: number; extra?: Record<string, unknown> },
): Promise<AutomationSendResult> {
  const config = await loadMenusConfig(deps, t.tenantId)
  const conv = await deps.data.withTenant(botCtx(t.tenantId), (tx) =>
    activeConversation(tx, t.tenantId, t.leadId),
  )
  const r = await deliverMenu(deps, t.channel, {
    tenantId: t.tenantId,
    leadId: t.leadId,
    conversationId: conv.id,
    phone: t.address,
    to: t.address,
    menu,
    intro: o.intro,
    source: kind,
    config: { ...config, expires_minutes: o.expiresMinutes },
    details: { automation: kind, ...o.extra },
  })
  const res = { ok: r.ok || Boolean(r.queued), messageId: r.messageId }
  await logNotice(deps, t, kind, res)
  return res
}
