import {
  bogotaDate,
  type ChannelType,
  DATA_REQUEST_TOPIC_LABELS,
  dataRequestDueOn,
  revocationConfirmationText,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversationContext } from '../../../db/schema'
import { auditSystem } from '../../../lib/audit'
import { contactHashKeys } from '../../data-rights/contact-hash'
import { upsertExclusion } from '../../data-rights/exclusion'
import { insertDataRequest, openRequestFor } from '../../data-rights/requests'
import { recordRevocation } from '../../data-rights/revocation'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { createEscalationDedup } from '../escalations'
import { deliverText } from '../pipeline/delivery'
import { baseText } from '../pipeline/inbound-media'
import { createdAtOf, type InboundJob, jobIdentity, type PipelineDeps } from '../pipeline/shared'
import {
  activeConversation,
  botCtx,
  type ConversationRow,
  ensureContext,
  findLeadByIdentity,
  insertMessage,
  type LeadRow,
  logStep,
} from '../store'
import { detectDataRightsIntent } from './intent'

/*
 * Derechos del titular en el pipeline de mensajes entrantes. Corre DESPUÉS de guardar el
 * mensaje (queda como prueba de la solicitud) y ANTES de la IA:
 *
 *  "no autorizo", "no me escriban más", "borren mis datos", "elimínenme de su base"… →
 *   1. evidencia `revocation` en consent_records (canal del chat);
 *   2. la identidad QUE ESCRIBIÓ (su número de WhatsApp o su cuenta de Instagram/Messenger) queda
 *      en excluidos (`revocation`, con huella). SEC-46: el teléfono "de contacto" que un cliente
 *      de Instagram/Messenger dio en el chat NO se excluye solo: nadie lo verificó y podría ser
 *      de otra persona. Queda en la escalación y el equipo, si corresponde, registra la
 *      revocatoria desde el panel (que sí excluye todas las identidades del lead);
 *   3. escalación `data_rights` (prioridad alta: pausa el bot y avisa al asesor por el outbox);
 *   4. solicitud de titular (reclamo, 15 días hábiles) enlazada a la escalación;
 *   5. confirmación breve al titular (texto legal `revocatoria/1`), si el asistente está activo.
 *  Todo lo de base en UNA transacción; la confirmación sale después (si falla, el resto queda).
 *
 * Mensajes posteriores de un contacto `revocation`: se guardan para el equipo (sin IA, sin
 * descargar ni transcribir archivos, sin respuesta automática) — `keepRevokedMessage`.
 */

const CHANNEL_LABEL: Record<ChannelType, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

export interface DataRightsTurn {
  job: InboundJob
  channelType: ChannelType
  lead: LeadRow
  conv: ConversationRow
  /** Mensaje ya guardado (queda como respondido: la IA nunca lo procesa). */
  messageId: string
  /** Texto guardado del mensaje (incluye la transcripción de un audio). */
  content: string
  tenantName: string
  botEnabled: boolean
}

/**
 * Marca el mensaje como ya atendido: si el equipo vuelve a incluir al contacto, la IA no recibe
 * la solicitud ni lo que escribió mientras estuvo excluido como mensajes por responder.
 */
async function markHandled(tx: Tx, tenantId: string, conversationId: string, messageId: string) {
  await ensureContext(tx, tenantId, conversationId)
  await tx
    .update(conversationContext)
    .set({ lastProcessedAt: createdAtOf(messageId), updatedAt: new Date() })
    .where(eq(conversationContext.conversationId, conversationId))
}

/** Texto propio del cliente (sin la cita del mensaje al que responde). */
function ownText(t: DataRightsTurn): string {
  return t.job.mediaRef ? t.content : t.job.text
}

/**
 * SEC-46: teléfono de contacto que el cliente dio por Instagram/Messenger (sin verificar): no se
 * excluye solo; se avisa al equipo para que decida desde el panel.
 */
function unverifiedPhoneNote(t: DataRightsTurn): string {
  if (t.channelType === 'whatsapp' || !t.lead.phone) return ''
  return ' El teléfono que dio en el chat no se excluyó automáticamente (no está verificado): si es suyo, registra la revocatoria desde el panel.'
}

/** Si el mensaje es una revocatoria o una solicitud de supresión, la tramita y devuelve true. */
export async function handleDataRightsRequest(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  t: DataRightsTurn,
): Promise<boolean> {
  const text = ownText(t)
  const intent = detectDataRightsIntent(text)
  if (!intent) return false
  const { tenantId } = t.job
  const now = deps.integrations.clock.now()
  const today = bogotaDate(now)
  const topic = intent === 'suppression' ? 'suppression' : 'revocation'
  const label = CHANNEL_LABEL[t.channelType]
  const keys = contactHashKeys(deps.env)
  const excerpt = text.trim().slice(0, 300)

  const outcome = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    await markHandled(tx, tenantId, t.conv.id, t.messageId)
    await recordRevocation(tx, { tenantId, leadId: t.lead.id, channel: t.channelType })
    await upsertExclusion(tx, {
      tenantId,
      identity: { channel: t.channelType, id: t.job.from },
      keys,
      source: 'revocation',
      name: t.lead.name,
      reason:
        intent === 'suppression'
          ? `Pidió suprimir sus datos por ${label} el ${today}`
          : `Revocó la autorización por ${label} el ${today}`,
      createdBy: null,
    })
    const dueOn = dataRequestDueOn('claim', today)
    const esc = await createEscalationDedup(
      tx,
      tenantId,
      {
        leadId: t.lead.id,
        conversationId: t.conv.id,
        reason: 'data_rights',
        reasonDetail: `${DATA_REQUEST_TOPIC_LABELS[topic]} (Ley 1581) pedida por ${label}: «${excerpt}». Responder a más tardar el ${dueOn} (15 días hábiles).${unverifiedPhoneNote(t)}`,
        priority: 'high',
        origin: 'automatic',
      },
      now,
    )
    const existing = await openRequestFor(tx, t.lead.id, topic)
    const request =
      existing ??
      (await insertDataRequest(tx, {
        tenantId,
        leadId: t.lead.id,
        kind: 'claim',
        topic,
        channel: t.channelType,
        origin: 'chat',
        receivedOn: today,
        notes: `Mensaje del titular: «${excerpt}»`,
        escalationId: esc.escalation.id,
      }))
    if (!existing) {
      await auditSystem(tx, {
        tenantId,
        action: 'data_request.created',
        entity: 'data_request',
        entityId: request.id,
        diff: { leadId: t.lead.id, kind: 'claim', topic, origin: 'chat', dueOn: request.dueOn },
      })
    }
    return { requestId: request.id, escalationId: esc.escalation.id }
  })

  if (channel && t.botEnabled) {
    await deliverText(deps, channel, {
      tenantId,
      leadId: t.lead.id,
      conversationId: t.conv.id,
      phone: t.job.from,
      to: t.job.replyTo,
      text: revocationConfirmationText(t.tenantName),
    })
  }
  await logStep(deps, {
    tenantId,
    phone: t.job.from,
    leadId: t.lead.id,
    whatsappMsgId: t.job.messageId,
    step: 'agent_done',
    status: 'skipped',
    details: { reason: 'data_rights', intent, ...outcome },
  })
  return true
}

/**
 * Mensaje de un contacto que revocó la autorización: se guarda en su conversación para que el
 * equipo lo lea (sin IA, sin descargar archivos, sin respuesta). Sin lead → se descarta.
 */
export async function keepRevokedMessage(
  deps: PipelineDeps,
  job: InboundJob,
  channelType: ChannelType,
): Promise<void> {
  const { tenantId } = job
  const leadId = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const found = await findLeadByIdentity(
      tx,
      tenantId,
      channelType === 'whatsapp'
        ? { channel: 'whatsapp', identity: jobIdentity(job) }
        : { channel: channelType, userId: job.from },
    )
    if (!found) return null
    const conv = await activeConversation(tx, tenantId, found.lead.id)
    const text = job.mediaRef
      ? `[El cliente envió un archivo (${job.type}); no se procesa porque revocó la autorización]${job.text ? `\n${job.text}` : ''}`
      : baseText(job)
    if (!text) return found.lead.id
    const saved = await insertMessage(tx, {
      tenantId,
      conversationId: conv.id,
      leadId: found.lead.id,
      role: 'user',
      content: text,
      whatsappMessageId: job.messageId || null,
    })
    await markHandled(tx, tenantId, conv.id, saved.id)
    return found.lead.id
  })
  await logStep(deps, {
    tenantId,
    phone: job.from,
    leadId,
    whatsappMsgId: job.messageId,
    step: 'spam_check',
    status: 'blocked',
    details: { reason: 'revoked', kept: Boolean(leadId) },
  })
}
