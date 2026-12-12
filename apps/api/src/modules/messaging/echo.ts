import { auditSystem } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import type { ResolvedChannel } from '../whatsapp/channels'
import { skipOwnEcho } from './own-echo'
import type { InboundJob, PipelineDeps } from './pipeline'
import { HUMAN_STARTED } from './pipeline/contact-chat'
import { isExcluded } from './pipeline/inbound-media'
import { jobIdentity } from './pipeline/shared'
import {
  activeConversation,
  botCtx,
  findLeadByIdentity,
  insertMessage,
  logStep,
  setBotPaused,
  upsertLeadByChannel,
} from './store'
import { insertWhatsappContact } from './whatsapp-lead'

export { firstEchoDelivery } from './own-echo'

/*
 * `is_echo` de Instagram/Messenger: Meta reenvía al webhook TODO lo que sale de la cuenta.
 *  - Lo envió el asistente (o un asesor desde el panel, que también sale por la API) → se ignora:
 *    ya está registrado. Se reconoce por el `app_id` de nuestra app, por el id del mensaje ya
 *    guardado o por el texto COMPLETO de un envío reciente a ese chat (`own-echo.ts`).
 *  - Lo escribió una persona del equipo desde la app de Instagram, Messenger o Meta Business
 *    Suite (`app_id` de la bandeja de la página, otro o ninguno) → se registra como mensaje de
 *    un asesor (`human_via_provider`) y el bot queda en pausa (`agent_reply`), igual que cuando
 *    se responde desde el panel: el asistente no se cruza con la persona. La auto-despausa lo
 *    reactiva según `auto_despause`.
 */

/**
 * WhatsApp por QR (Evolution) también avisa lo que sale del celular (`fromMe`). Si lo
 * escribió una persona desde la app de WhatsApp, se registra como mensaje del asesor y el
 * asistente queda en pausa (como al responder desde el panel).
 * si a quien le escribe todavía no está en el CRM, se crea como CONTACTO (no lead: lo será
 * cuando responda) con su chat y el asistente APAGADO (`human_started`, no se reactiva solo).
 * Nunca para excluidos, bloqueados, revocados ni spam; los grupos y el historial viejo ya se
 * descartan antes (`pipeline/inbound.ts`). El nombre del perfil de un `fromMe` es el del negocio:
 * no se usa.
 */
export async function handleWhatsappEcho(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<void> {
  const tenantId = job.tenantId
  const base = { tenantId, phone: job.from, whatsappMsgId: job.messageId }
  if (await skipOwnEcho(deps, channel, job)) return
  const content =
    job.text.trim() ||
    (job.mediaRef || job.type !== 'unknown' ? '[Adjunto enviado desde WhatsApp]' : '')
  const identity = jobIdentity(job)
  const known = content
    ? await deps.data.withTenant(botCtx(tenantId), (tx) =>
        findLeadByIdentity(tx, tenantId, { channel: 'whatsapp', identity }),
      )
    : null
  const excluded =
    content && !known ? await isExcluded(deps, tenantId, job.from, 'whatsapp', identity) : null
  const saved =
    content && (known || !excluded)
      ? await deps.data.withTenant(botCtx(tenantId), async (tx) => {
          const found = await findLeadByIdentity(tx, tenantId, { channel: 'whatsapp', identity })
          const contact = found ? null : await insertWhatsappContact(tx, tenantId, identity)
          const lead = found?.lead ?? contact?.lead
          if (!lead) return null
          const conv = await activeConversation(tx, tenantId, lead.id)
          await insertMessage(tx, {
            tenantId,
            conversationId: conv.id,
            leadId: lead.id,
            role: 'assistant',
            content,
            whatsappMessageId: job.messageId || null,
            deliveryStatus: 'sent',
            humanViaProvider: true,
            ...(contact ? { channelId: job.channelId ?? null } : {}),
          })
          // Chat nacido del celular: apagado hasta que una persona lo encienda (como el chat
          // nuevo de la Bandeja); en un chat que ya existía, la pausa de siempre (`agent_reply`).
          const reason = contact || lead.leadSince === null ? HUMAN_STARTED : 'agent_reply'
          if (!conv.botPaused) {
            await setBotPaused(tx, conv, true, reason)
            await emitDomainEvent(tx, tenantId, 'lead.bot_paused', {
              leadId: lead.id,
              conversationId: conv.id,
              reason,
            })
          }
          if (contact?.created) {
            await auditSystem(tx, {
              tenantId,
              action: 'contact.created',
              entity: 'lead',
              entityId: lead.id,
              diff: { via: 'whatsapp_app', conversationId: conv.id },
            })
          }
          return lead
        })
      : null
  await logStep(deps, {
    ...base,
    leadId: saved?.id,
    step: saved ? 'log_user_msg' : 'received',
    status: saved ? 'ok' : 'skipped',
    details: saved
      ? { reason: 'human_via_provider', app: 'WhatsApp' }
      : { reason: excluded ? `from_me_${excluded}` : 'from_me' },
  })
}

export async function handleEcho(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<void> {
  const tenantId = job.tenantId
  const base = { tenantId, phone: job.from, whatsappMsgId: job.messageId }
  if (await skipOwnEcho(deps, channel, job)) return
  const channelType = job.channelType === 'messenger' ? 'messenger' : 'instagram'
  const app = channelType === 'messenger' ? 'Messenger' : 'Instagram'
  const content =
    job.text.trim() ||
    (job.mediaRef || job.type !== 'unknown' ? `[Adjunto enviado desde ${app}]` : '')
  if (!content) return
  // a quien aún no está en el CRM se le crea CONTACTO (no lead), salvo si está excluido o
  // bloqueado.
  const who = { channel: channelType, userId: job.from } as const
  const known = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    findLeadByIdentity(tx, tenantId, who),
  )
  const excluded = known ? null : await isExcluded(deps, tenantId, job.from, channelType)
  if (excluded) {
    await logStep(deps, {
      ...base,
      step: 'received',
      status: 'skipped',
      details: { reason: `from_me_${excluded}`, app },
    })
    return
  }

  const saved = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const { lead, isNew } = await upsertLeadByChannel(
      tx,
      tenantId,
      { ...who, channelId: job.channelId, name: null },
      { planLimits: false, asContact: true },
    )
    const conv = await activeConversation(tx, tenantId, lead.id)
    const msg = await insertMessage(tx, {
      tenantId,
      conversationId: conv.id,
      leadId: lead.id,
      role: 'assistant',
      content,
      whatsappMessageId: job.messageId || null,
      deliveryStatus: 'sent',
      humanViaProvider: true,
    })
    const reason = lead.leadSince === null ? HUMAN_STARTED : 'agent_reply'
    if (!conv.botPaused) {
      await setBotPaused(tx, conv, true, reason)
      await emitDomainEvent(tx, tenantId, 'lead.bot_paused', {
        leadId: lead.id,
        conversationId: conv.id,
        reason,
      })
    }
    if (isNew) {
      await auditSystem(tx, {
        tenantId,
        action: 'contact.created',
        entity: 'lead',
        entityId: lead.id,
        diff: { via: `${channelType}_app`, conversationId: conv.id },
      })
    }
    return { lead, msg }
  })
  await logStep(deps, {
    ...base,
    leadId: saved.lead.id,
    step: 'log_user_msg',
    status: 'ok',
    details: { reason: 'human_via_provider', app },
  })
}
