import type { NewChatInput, NewChatResult } from '@inmobiliaria/contracts'
import { and, countDistinct, eq, gt, inArray, isNotNull } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { conversations, leads, messages, whatsappChannels } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { digits } from '../../integrations/whatsapp'
import { META_UNDELIVERABLE_CODE, metaErrorCode } from '../../integrations/whatsapp/meta-contacts'
import { REOPEN_TEMPLATE_NAME } from '../../integrations/whatsapp/template-specs'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { recordConsent } from '../consents/record'
import { conversationRoute } from '../messaging/conversation-route'
import { proactiveBlock, proactiveBlockMessage } from '../messaging/proactive-guard'
import { activeConversation, findLeadByIdentity, insertMessage } from '../messaging/store'
import { requestContactAvatar } from './avatar'
import { type CheckOutcome, checkNewChat } from './new-chat-check'
import { reopenParams } from './reply'
import { itemIn, publishTaken } from './service'
import { inboxLimits } from './settings'

/*
 * Chat NUEVO iniciado por un asesor (CANALES-Y-BANDEJA.md §14.2). Nada se crea al abrir el
 * diálogo ni al comprobar: el CONTACTO (todavía NO es lead, lo será cuando responda; origen
 * `advisor`, asignado a quien lo inicia, autorización declarada como en un lead manual) y la
 * conversación (asistente APAGADO: `human_started`, tomada por quien la inicia) se crean AL
 * ENVIAR, en una sola transacción.
 *  - QR (Evolution): número comprobado otra vez aquí (nunca se confía en el cliente), anti-spam
 *    (calentamiento, tope de chats nuevos por línea y día) y el texto sale por el worker.
 *  - API de Meta (o Twilio): la plantilla `retomar_conversacion` se envía ANTES de guardar nada;
 *    si Meta responde 131026 (sin WhatsApp) o cualquier error, no queda ni contacto ni conversación.
 *    Si el 131026 llega después por el webhook de estado, `new-chat-rollback.ts` lo deshace.
 * Si el número ya tiene chat abierto se responde 409 con ese chat (no se duplica).
 */

type Deps = Pick<AppDeps, 'env' | 'cipher' | 'integrations' | 'data' | 'logger'>

const DAY = 24 * 3600_000
const PAUSE_REASON = 'human_started'

function refuse(o: CheckOutcome): never {
  switch (o.status) {
    case 'existing':
      throw errors.conflict('Ya tienes un chat con este número', {
        conversationId: o.existing?.conversationId ?? null,
      })
    case 'no_whatsapp':
      throw new AppError(409, 'NO_WHATSAPP', 'Este número no tiene WhatsApp: no se creó nada.')
    case 'blocked':
      throw new AppError(409, 'PROACTIVE_LIMIT', proactiveBlockMessage('blocked'), {
        reason: 'blocked',
      })
    case 'excluded':
      throw new AppError(409, 'PROACTIVE_LIMIT', proactiveBlockMessage('opt_out'), {
        reason: 'opt_out',
      })
    case 'check_failed':
      throw new AppError(
        502,
        'PROVIDER_ERROR',
        'WhatsApp no respondió al comprobar el número. Intenta de nuevo en un momento.',
      )
    default:
      throw errors.invalidState('No hay una línea de WhatsApp conectada para enviar')
  }
}

/** Chats nuevos que abrió la línea (cualquiera de sus vías) en las últimas 24 h. */
async function newChatsToday(tx: Tx, numberId: string, now: Date): Promise<number> {
  const vias = tx
    .select({ id: whatsappChannels.id })
    .from(whatsappChannels)
    .where(eq(whatsappChannels.numberId, numberId))
  const [row] = await tx
    .select({ n: countDistinct(conversations.id) })
    .from(conversations)
    .innerJoin(messages, eq(messages.conversationId, conversations.id))
    .where(
      and(
        isNotNull(conversations.openedBy),
        gt(conversations.createdAt, new Date(now.getTime() - DAY)),
        inArray(messages.channelId, vias),
      ),
    )
  return row?.n ?? 0
}

async function assertNotSpam(tx: Tx, scope: Scope, o: CheckOutcome, now: Date) {
  const tenantId = scope.auth.tenant.id
  const limits = await inboxLimits(tx, tenantId)
  const route = o.line ? await conversationRoute(tx, { lastInboundChannelId: o.channelId }) : null
  const reason = await proactiveBlock(tx, {
    tenantId,
    phone: o.phone,
    route,
    reopenSentAt: null,
    now,
    maxPer24h: limits.proactiveMaxPer24h,
  })
  if (reason) throw new AppError(409, 'PROACTIVE_LIMIT', proactiveBlockMessage(reason), { reason })
  if (
    o.line?.provider === 'evolution' &&
    (await newChatsToday(tx, o.line.numberId, now)) >= limits.newChatsPerDay
  ) {
    throw new AppError(409, 'PROACTIVE_LIMIT', proactiveBlockMessage('daily_new_chats'), {
      reason: 'daily_new_chats',
    })
  }
}

/** Plantilla de Meta ANTES de guardar: sin WhatsApp o con error, no se crea nada. */
async function sendTemplateFirst(deps: Deps, scope: Scope, o: CheckOutcome, text: string) {
  if (!o.channel) refuse({ ...o, status: 'no_line' })
  try {
    const res = await o.channel.provider.sendTemplate(digits(o.phone), {
      name: REOPEN_TEMPLATE_NAME,
      params: reopenParams(null, scope.auth.fullName, scope.auth.tenant.name),
      fallbackText: text,
    })
    return res.messageId
  } catch (err) {
    const code = metaErrorCode(err)
    deps.logger.warn({ err: errorMessage(err), code }, 'chat nuevo: plantilla rechazada')
    if (code === META_UNDELIVERABLE_CODE) refuse({ ...o, status: 'no_whatsapp' })
    throw new AppError(
      502,
      'PROVIDER_ERROR',
      'WhatsApp no aceptó la plantilla (revisa que esté aprobada en Conectores › Canales). No se creó nada.',
    )
  }
}

/**
 * quien recibe el chat nuevo queda como CONTACTO (`lead_since` NULL), no como lead: pasa a
 * lead cuando responda (`leads/contact.ts`). Si el número ya estaba (lead o contacto, también por
 * alias de una fusión) se reutiliza tal cual. Sin uso del plan ni `lead.created`.
 */
async function upsertAdvisorContact(
  tx: Tx,
  scope: Scope,
  a: { phone: string; name: string | null; profileName: string | null },
) {
  const tenantId = scope.auth.tenant.id
  const found = await findLeadByIdentity(tx, tenantId, { channel: 'whatsapp', phone: a.phone })
  if (found) return { lead: found.lead, created: false }
  const [lead] = await tx
    .insert(leads)
    .values({
      tenantId,
      phone: a.phone,
      // el que escribió el asesor; si no, el del perfil (el asistente no lo usa).
      name: a.name ?? a.profileName,
      nameSource: a.name ? 'agent' : a.profileName ? 'profile' : null,
      profileName: a.profileName,
      source: 'advisor',
      assignedTo: scope.auth.userId,
      leadSince: null,
    })
    .onConflictDoNothing()
    .returning()
  if (!lead) {
    const again = await findLeadByIdentity(tx, tenantId, { channel: 'whatsapp', phone: a.phone })
    if (!again) throw new Error('No se pudo registrar el contacto')
    return { lead: again.lead, created: false }
  }
  // Ley 1581: quien abre el chat declaró la autorización del titular (como un lead manual).
  await recordConsent(tx, {
    tenantId,
    subjectType: 'lead',
    subjectId: lead.id,
    purpose: 'manual_entry',
    channel: 'panel',
    declaredBy: scope.auth.userId,
  })
  await audit(tx, scope, {
    action: 'contact.created',
    entity: 'lead',
    entityId: lead.id,
    diff: { phone: lead.phone, name: lead.name, source: 'advisor' },
  })
  return { lead, created: true }
}

export async function startNewChat(
  deps: Deps,
  scope: Scope,
  input: NewChatInput,
  now: Date,
): Promise<NewChatResult> {
  const o = await checkNewChat(deps, scope, input)
  if (o.status !== 'ready' && o.status !== 'unverifiable') refuse(o)
  if (o.status === 'unverifiable' && !o.requiresTemplate) refuse({ ...o, status: 'check_failed' })
  const template = o.requiresTemplate
  const text = template ? (o.templatePreview ?? '') : (input.text ?? '')
  if (!text)
    throw errors.validation('Escribe el primer mensaje', [
      { path: ['text'], message: 'Escribe el primer mensaje' },
    ])
  await scope.db.read((tx) => assertNotSpam(tx, scope, o, now))
  const sentId = template ? await sendTemplateFirst(deps, scope, o, text) : null
  const me = scope.auth.userId
  const out = await scope.db.run(async (tx) => {
    const { lead, created } = await upsertAdvisorContact(tx, scope, {
      phone: o.phone,
      name: input.name ?? null,
      profileName: o.profileName,
    })
    const conv = await activeConversation(tx, scope.auth.tenant.id, lead.id)
    const [opened] = await tx
      .update(conversations)
      .set({
        openedBy: conv.lastMessageAt ? conv.openedBy : me,
        takenBy: me,
        takenAt: now,
        botPaused: true,
        botPausedAt: now,
        botPausedReason: PAUSE_REASON,
        ...(template ? { reopenSentAt: now } : {}),
      })
      .where(eq(conversations.id, conv.id))
      .returning()
    const msg = await insertMessage(tx, {
      tenantId: conv.tenantId,
      conversationId: conv.id,
      leadId: lead.id,
      role: 'assistant',
      content: text,
      senderUserId: me,
      deliveryStatus: template ? 'sent' : 'pending',
      whatsappMessageId: sentId,
      channelId: o.channelId,
    })
    if (!conv.botPaused) {
      await emitDomainEvent(tx, conv.tenantId, 'lead.bot_paused', {
        leadId: lead.id,
        conversationId: conv.id,
        reason: PAUSE_REASON,
      })
    }
    if (!template) {
      await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
        conversationId: conv.id,
        messageId: msg.id,
      })
    }
    await audit(tx, scope, {
      action: 'conversation.started',
      entity: 'conversation',
      entityId: conv.id,
      diff: {
        leadId: lead.id,
        contactCreated: created,
        numberId: o.line?.numberId ?? null,
        provider: o.line?.provider ?? null,
        verified: o.verified,
        template,
      },
    })
    if (opened) await publishTaken(tx, scope, opened)
    return { conversationId: conv.id, leadId: lead.id, contactCreated: created }
  })
  // foto de perfil del contacto en segundo plano (solo la vía QR la entrega).
  if (o.line?.provider === 'evolution') {
    await requestContactAvatar(deps, scope.auth.tenant.id, out.leadId)
  }
  const item = await scope.db.read((tx) => itemIn(tx, scope, out.conversationId, now))
  return { ...out, item }
}
