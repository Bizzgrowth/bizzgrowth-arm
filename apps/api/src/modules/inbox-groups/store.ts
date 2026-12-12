import { maskPhone } from '@inmobiliaria/contracts'
import { and, desc, eq, gte, isNotNull, isNull } from 'drizzle-orm'
import { inboundDedup, messages } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { enqueueMessageMedia, inboundMedia, inboundRichColumns } from '../inbox-messages/inbound'
import { type MediaResult, processMedia } from '../messaging/pipeline/media-understanding'
import { type InboundJob, jobIdentity, type PipelineDeps } from '../messaging/pipeline/shared'
import { botCtx, insertMessage, logStep, tenantInfo } from '../messaging/store'
import type { ResolvedChannel } from '../whatsapp/channels'
import { inboundRouteOf, isOldHistory } from '../whatsapp/numbers/inbound'
import { lineAuthor, resolveAuthor, type StoredAuthor } from './author'
import { ensureGroupChat, nameIsStale, refreshGroupName } from './group-row'

/*
 * GUARDAR los mensajes de los grupos de WhatsApp donde está la línea (QR/Evolution) para
 * verlos en la Bandeja (COPILOTO-REGLAS E4/X5). Lo llama el pipeline (`pipeline/inbound.ts`) ANTES
 * del copiloto, para todo mensaje de grupo, y nunca lo interrumpe (los errores quedan en el
 * monitor). Reglas:
 *  - La IA NUNCA lee ni contesta un grupo: aquí no hay turno, ni lead, ni descripción de fotos;
 *    las notas de voz se transcriben solo con el transcriptor propio (`processMedia` `team_chat`).
 *  - Interruptor por inmobiliaria `settings.inbox.show_groups` (por defecto encendido), leído en
 *    cada mensaje: apagado = no se guarda nada nuevo.
 *  - Un mensaje se guarda una vez (`inbound_dedup` con su propia clave, sin quitarle el turno al
 *    copiloto) y sin el historial viejo que Evolution reenvía al reconectar.
 *  - Lo que envía la línea (`fromMe`: el copiloto, los avisos o alguien desde el celular) también
 *    se ve; lo que envió la plataforma ya está guardado (mismo id o pendiente con el mismo texto).
 * El monitor solo guarda el celular ENMASCARADO del participante (B4).
 */

/** Ventana para reconocer el eco de un mensaje enviado desde la plataforma sin id todavía. */
const OWN_ECHO_MS = 2 * 60_000

async function firstGroupDelivery(deps: PipelineDeps, job: InboundJob): Promise<boolean> {
  if (!job.messageId) return true
  const rows = await deps.data.withSystem((tx) =>
    tx
      .insert(inboundDedup)
      .values({
        provider: job.provider,
        messageId: `${job.channelId}:${job.messageId}:grupo`,
        tenantId: job.tenantId,
        senderKey: null,
        doneAt: deps.integrations.clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: inboundDedup.messageId }),
  )
  return rows.length > 0
}

/** Sin nada que mostrar: votos de encuesta, mensajes de protocolo o vacíos. */
const isEmpty = (job: InboundJob) =>
  !job.text?.trim() && !job.mediaRef && !job.location && !job.contacts?.length

export async function keepGroupMessage(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<void> {
  if (!job.isGroup || (job.channelType ?? 'whatsapp') !== 'whatsapp') return
  if (job.provider !== 'evolution' || !job.replyTo.endsWith('@g.us')) return
  const base = {
    tenantId: job.tenantId,
    phone: job.fromMe ? null : maskPhone(job.from),
    whatsappMsgId: job.messageId,
    step: 'group_kept',
  }
  try {
    const info = await deps.data.withTenant(botCtx(job.tenantId), (tx) =>
      tenantInfo(tx, job.tenantId),
    )
    if (info?.settings.inbox.show_groups === false) {
      await logStep(deps, { ...base, status: 'skipped', details: { reason: 'groups_off' } })
      return
    }
    if (isEmpty(job)) return
    const route = await inboundRouteOf(deps, job.tenantId, job.channelId)
    if (!route) return
    if (isOldHistory(route, new Date(job.timestamp))) return
    if (!(await firstGroupDelivery(deps, job))) return
    await keep(deps, channel?.row.id === job.channelId ? channel : null, job)
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err) }, 'grupos: no se pudo guardar el mensaje')
    await logStep(deps, { ...base, status: 'error', details: { reason: 'store_failed' } })
  }
}

/** ¿Es el eco de lo que la plataforma ya guardó? (por id, o pendiente con el mismo texto) */
async function ownEcho(deps: PipelineDeps, job: InboundJob, conversationId: string) {
  const since = new Date(deps.integrations.clock.now().getTime() - OWN_ECHO_MS)
  return deps.data.withTenant(botCtx(job.tenantId), async (tx) => {
    const [byId] = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(eq(messages.tenantId, job.tenantId), eq(messages.whatsappMessageId, job.messageId)),
      )
      .limit(1)
    if (byId) return true
    const pending = await tx
      .select({ id: messages.id, content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNotNull(messages.senderUserId),
          isNull(messages.whatsappMessageId),
          gte(messages.createdAt, since),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(5)
    const text = job.text.trim()
    return pending.some((p) => p.content.trim() === text)
  })
}

async function keep(deps: PipelineDeps, channel: ResolvedChannel | null, job: InboundJob) {
  const tenantId = job.tenantId
  const { group, conv } = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    ensureGroupChat(tx, { tenantId, channelId: job.channelId, jid: job.replyTo }),
  )
  if (nameIsStale(group, deps.integrations.clock.now())) {
    await refreshGroupName(deps, channel, group)
  }
  if (job.fromMe && job.messageId && (await ownEcho(deps, job, conv.id))) return
  const id = jobIdentity(job)
  const author: StoredAuthor = job.fromMe
    ? lineAuthor()
    : await resolveAuthor(deps, tenantId, id, job.senderName)
  // Multimedia por el MISMO camino de la Bandeja (sin IA: solo archivo y transcripción propia).
  const media: MediaResult | null =
    channel && job.mediaRef ? await processMedia(deps, channel, job, 'team_chat') : null
  const transcript = media?.transcript ?? null
  const saved = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const rich = await inboundRichColumns(
      tx,
      conv.id,
      job,
      inboundMedia(job, media?.stored ?? null, transcript, null),
    )
    const row = await insertMessage(tx, {
      extra: { ...rich, author },
      tenantId,
      conversationId: conv.id,
      leadId: null,
      // La línea escribe como «asistente» (saliente); los participantes, como entrantes.
      role: job.fromMe ? 'assistant' : 'user',
      content: (job.text ?? '').trim() || transcript || '',
      whatsappMessageId: job.messageId || null,
      mediaUrl: media?.url ?? null,
      mediaType: job.mediaRef ? job.type : null,
      channelId: job.channelId,
      ...(job.fromMe ? { deliveryStatus: 'sent' as const } : {}),
    })
    return { id: row.id, media: rich.media }
  })
  await enqueueMessageMedia(deps.integrations.queue, tenantId, saved.id, saved.media)
  await logStep(deps, {
    tenantId,
    phone: job.fromMe ? null : maskPhone(job.from),
    whatsappMsgId: job.messageId,
    step: 'group_kept',
    status: 'ok',
    details: { type: job.type, fromMe: job.fromMe, media: Boolean(media?.stored) },
  })
}
