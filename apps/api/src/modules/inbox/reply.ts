import type { ConversationTemplateResult, ProactiveBlockReason } from '@inmobiliaria/contracts'
import { and, count, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations, leads, messages } from '../../db/schema'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { toMessage } from '../leads/mappers'
import { contactConversation, withLead } from '../messaging/conversation-kind'
import { type ConversationRoute, conversationRoute } from '../messaging/conversation-route'
import { conversationWindow, windowClosedMessage } from '../messaging/conversation-window'
import { proactiveBlock, proactiveBlockMessage } from '../messaging/proactive-guard'
import { insertMessage, setBotPaused } from '../messaging/store'
import { contactIdentity, findBlock } from './blocks'
import { inboxLimits } from './settings'

/*
 * Respuesta HUMANA con la ventana de 24 h y el anti-spam (CANALES-Y-BANDEJA.md §6.4 y §7):
 *  - `assertCanReply`: lo usa `POST /v1/conversations/:id/messages` antes de guardar. Fuera de
 *    la ventana: QR permite UN mensaje (marca `reopen_sent_at`); Meta exige la plantilla.
 *  - `sendReopenTemplate`: `POST /v1/conversations/:id/template` (`retomar_conversacion`; por QR
 *    sale su texto equivalente). Una sola reapertura hasta que el cliente responda.
 * El worker vuelve a validar al enviar (`messaging/manual-reply.ts`).
 */

type ConversationRow = typeof conversations.$inferSelect
type LeadRow = typeof leads.$inferSelect

export async function humanWindow(tx: Tx, conv: ConversationRow, lead: LeadRow, now: Date) {
  const route = lead.channel === 'whatsapp' ? await conversationRoute(tx, conv) : null
  const window = conversationWindow(
    {
      channel: lead.channel,
      provider: route?.active?.provider ?? null,
      lastInboundAt: conv.lastInboundAt,
      lastInboundProvider: conv.lastInboundProvider,
      reopenSentAt: conv.reopenSentAt,
      humanStarted: conv.openedBy !== null,
    },
    now,
  )
  return { route, window }
}

const spam = (reason: ProactiveBlockReason) =>
  new AppError(409, 'PROACTIVE_LIMIT', proactiveBlockMessage(reason), { reason })

/** nadie escribe a un contacto bloqueado (hay que desbloquearlo antes). */
async function assertNotBlocked(tx: Tx, lead: LeadRow) {
  const id = contactIdentity(lead)
  if (id && (await findBlock(tx, lead.tenantId, id.channel, id.contactId))) throw spam('blocked')
}

/** chat nuevo sin respuesta del cliente → máximo `unansweredMax` mensajes del asesor. */
async function assertUnansweredCap(tx: Tx, conv: ConversationRow) {
  if (!conv.openedBy || conv.lastInboundAt) return
  const { unansweredMax } = await inboxLimits(tx, conv.tenantId)
  const [row] = await tx
    .select({ n: count() })
    .from(messages)
    .where(and(eq(messages.conversationId, conv.id), eq(messages.role, 'assistant')))
  if ((row?.n ?? 0) >= unansweredMax) throw spam('unanswered')
}

function windowClosed(action: string, channel: string, closesAt: Date | null) {
  const a = action as Parameters<typeof windowClosedMessage>[0]
  return new AppError(409, 'WINDOW_CLOSED', windowClosedMessage(a, channel), {
    action: a,
    closesAt: closesAt?.toISOString() ?? null,
  })
}

async function assertNotSpam(
  tx: Tx,
  conv: ConversationRow,
  lead: LeadRow,
  route: ConversationRoute | null,
  now: Date,
) {
  const { proactiveMaxPer24h } = await inboxLimits(tx, conv.tenantId)
  const reason = await proactiveBlock(tx, {
    tenantId: conv.tenantId,
    phone: lead.phone,
    route,
    reopenSentAt: conv.reopenSentAt,
    now,
    maxPer24h: proactiveMaxPer24h,
  })
  if (reason) throw spam(reason)
}

/** Conversación de un CONTACTO y su lead (una de grupo responde como inexistente). */
export async function loadForReply(tx: Tx, id: string) {
  const [row] = await tx
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), contactConversation))
    .limit(1)
    .for('update')
  const conv = withLead(row)
  if (!conv) throw errors.notFound('Conversación')
  const [lead] = await tx.select().from(leads).where(eq(leads.id, conv.leadId))
  if (!lead) throw errors.notFound('Conversación')
  return { conv, lead }
}

/**
 * ¿Una persona puede escribir texto libre ahora? Devuelve `reopen` si este mensaje ES la única
 * reapertura por QR (ya marcada en la conversación) y la vía por la que saldría.
 */
export async function assertCanReply(
  tx: Tx,
  conv: ConversationRow,
  lead: LeadRow,
  now: Date,
): Promise<{ reopen: boolean; channelId: string | null }> {
  await assertNotBlocked(tx, lead)
  const { route, window } = await humanWindow(tx, conv, lead, now)
  const channelId = route?.active?.id ?? null
  if (window.action === 'reply') {
    await assertUnansweredCap(tx, conv)
    return { reopen: false, channelId }
  }
  if (window.action !== 'reopen_text') throw windowClosed(window.action, lead.channel, null)
  await assertNotSpam(tx, conv, lead, route, now)
  await tx.update(conversations).set({ reopenSentAt: now }).where(eq(conversations.id, conv.id))
  return { reopen: true, channelId }
}

const firstName = (s: string | null | undefined) => s?.trim().split(/\s+/)[0] ?? ''

/** Texto de `retomar_conversacion` (mismo orden de variables que `template-specs.ts`). */
export function reopenParams(client: string | null, advisor: string, tenant: string): string[] {
  return [firstName(client) || 'de nuevo', firstName(advisor) || 'tu asesor', tenant]
}

export function reopenText(params: string[]): string {
  const [client, advisor, tenant] = params
  return `Hola ${client}, te escribe ${advisor} de ${tenant} sobre tu consulta. ¿Quieres que sigamos con la información que pediste?`
}

export async function sendReopenTemplate(
  scope: Scope,
  id: string,
  now: Date,
): Promise<ConversationTemplateResult> {
  return scope.db.run(async (tx) => {
    const { conv, lead } = await loadForReply(tx, id)
    if (conv.status === 'closed') throw errors.invalidState('La conversación está cerrada')
    if (lead.channel !== 'whatsapp') {
      throw errors.invalidState('La plantilla de reapertura es solo para WhatsApp')
    }
    await assertNotBlocked(tx, lead)
    const { route, window } = await humanWindow(tx, conv, lead, now)
    if (window.action === 'reply') {
      throw errors.invalidState('La conversación está dentro de las 24 h: escribe tu mensaje')
    }
    if (window.action === 'wait') throw windowClosed('wait', lead.channel, null)
    await assertNotSpam(tx, conv, lead, route, now)
    const params = reopenParams(lead.name, scope.auth.fullName, scope.auth.tenant.name)
    const row = await insertMessage(tx, {
      tenantId: conv.tenantId,
      conversationId: conv.id,
      leadId: conv.leadId,
      role: 'assistant',
      content: reopenText(params),
      senderUserId: scope.auth.userId,
      deliveryStatus: 'pending',
      channelId: route?.active?.id ?? null,
    })
    await tx.update(conversations).set({ reopenSentAt: now }).where(eq(conversations.id, conv.id))
    if (!conv.botPaused) {
      await setBotPaused(tx, conv, true, 'agent_reply')
      await emitDomainEvent(tx, conv.tenantId, 'lead.bot_paused', {
        leadId: conv.leadId,
        conversationId: conv.id,
        reason: 'agent_reply',
      })
    }
    await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
      conversationId: conv.id,
      messageId: row.id,
      reopen: 'template',
    })
    await audit(tx, scope, {
      action: 'conversation.reopened',
      entity: 'conversation',
      entityId: conv.id,
      diff: { messageId: row.id, provider: route?.active?.provider ?? null },
    })
    return { sent: true as const, message: toMessage(row) }
  })
}
