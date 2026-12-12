import {
  type CopilotConfirmConfig,
  defaultCopilotConfirmConfig,
  emojiVote,
  maskPhone,
} from '@inmobiliaria/contracts'
import type { InboundMessage } from '../../integrations/whatsapp'
import { firstDelivery } from '../messaging/pipeline/inbound-media'
import { type InboundJob, type PipelineDeps, serializeInbound } from '../messaging/pipeline/shared'
import { botCtx, logStep, tenantInfo } from '../messaging/store'
import type { ResolvedChannel } from '../whatsapp/channels'
import type { ActionCtx } from './actions/types'
import { confirmProposal, refsFrom } from './confirm'
import { loadConfirmConfig } from './confirm-emojis'
import { authorizedMember, type CopilotChat, copilotChatOf, copilotEnabled, ignore } from './gate'
import { type ActionRow, closeProposal, proposalBySummary } from './proposals'
import { copilotScope } from './scope'
import { recordIn, replyInChat } from './store'
import { withTurnTrace } from './trace'

/*
 * 👍 / 👎 SOBRE EL RESUMEN (reglas B1 y B4 de COPILOTO-REGLAS.md). En Evolution 2.3.8 la
 * reacción llega como `messages.upsert` con `message.reactionMessage` (id del mensaje reaccionado y
 * emoji) y la `key` del upsert trae el chat y quién reaccionó (evolution-messages.ts,
 * `reactionMessage`). El webhook manda a esta cola SOLO las reacciones de un chat del copiloto
 * (`copilotReactions`); las demás siguen a la Bandeja como antes.
 *
 * Vale como SÍ (👍 con cualquier tono de piel, ✅, ✔️) o NO (👎 con tonos, ❌) únicamente si:
 * copiloto encendido · línea por QR · el mensaje reaccionado es el RESUMEN de una propuesta de ese
 * mismo chat · quien reacciona es una persona autorizada · es SU propuesta y sigue pendiente. Luego
 * se va por el MISMO camino que un SÍ/NO escrito (`confirmProposal` re-verifica nivel, permisos del
 * panel, interruptores y vencimiento; `closeProposal` cancela) y la respuesta sale citando el
 * resumen. Todo lo demás se ignora en silencio (`copilot_ignored` con su motivo), sin IA. Quitar la
 * reacción no deshace nada.
 *
 * (B7): QUÉ emojis valen lo decide cada inmobiliaria (Configuración › Notificaciones ›
 * Copiloto del equipo › «Confirmar con emojis», `confirm-emojis.ts`), leído en cada reacción sin
 * caché; con «Aceptar como reacción» apagado ninguna reacción confirma (`reaction_off`).
 */

/** Emoji de una reacción (cualquier tono de piel) → SÍ / NO según la lista; otro → null. */
export function reactionVote(
  emoji: string | null | undefined,
  config: CopilotConfirmConfig = defaultCopilotConfirmConfig(),
): 'yes' | 'no' | null {
  const e = (emoji ?? '').trim()
  return e ? emojiVote(e, config) : null
}

/**
 * Webhook: de las reacciones de personas, las que son de un chat del copiloto (grupo destino del
 * copiloto o chat directo de una persona de la lista). Solo esas se encolan para el copiloto.
 */
export async function copilotReactions(
  deps: Pick<PipelineDeps, 'data'>,
  route: { tenantId: string; channelId: string },
  reactions: Omit<InboundMessage, 'tenantId' | 'channelId'>[] | undefined,
): Promise<InboundMessage[]> {
  const out: InboundMessage[] = []
  for (const r of (reactions ?? []).slice(0, 20)) {
    const m: InboundMessage = { ...r, ...route }
    if (await copilotChatOf(deps, serializeInbound(m))) out.push(m)
  }
  return out
}

/** Cola: reacción en un chat del copiloto. false = el chat ya no es del copiloto (→ Bandeja). */
export async function handleCopilotReaction(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<boolean> {
  if (job.fromMe) return false
  const chat = await copilotChatOf(deps, job)
  if (!chat) return false
  if (!(await firstDelivery(deps, job))) return true
  const skip = async (reason: string) => {
    await ignore(deps, job, chat, reason)
    return true
  }
  if (!(await copilotEnabled(deps, job.tenantId))) return skip('copilot_off')
  if (channel?.row.provider !== 'evolution') return skip('channel_not_qr')
  const emoji = job.reaction?.action === 'unreact' ? null : (job.reaction?.emoji ?? null)
  if (!emoji) return skip('reaction_removed')
  const config = await loadConfirmConfig(deps, job.tenantId)
  if (!config.asReaction) return skip('reaction_off')
  const vote = reactionVote(emoji, config)
  if (!vote) return skip('reaction_other')
  const target = job.reaction?.mid
    ? await proposalBySummary(deps, job.tenantId, job.reaction.mid)
    : null
  if (!target || target.chat !== chat.chat) return skip('reaction_not_summary')
  const { member, reason } = await authorizedMember(deps, job)
  if (!member) return skip(reason ?? 'unknown_sender')
  const record = (status: 'handled' | 'ignored', why: string) =>
    recordIn(deps, {
      tenantId: job.tenantId,
      chat,
      member,
      messageId: job.messageId,
      // Solo el emoji de una reacción que se aplicó (nunca texto del chat).
      text: status === 'handled' ? emoji.slice(0, 16) : null,
      status,
      reason: why,
    })
  const refuse = async (why: string) => {
    await record('ignored', why)
    return skip(why)
  }
  if (!member.canQuery && !member.canEdit) return refuse('no_permission')
  if (target.memberId !== member.id) return refuse('reaction_other_member')
  if (target.status !== 'pending') return refuse('reaction_not_pending')
  await record('handled', vote === 'yes' ? 'reaction_yes' : 'reaction_no')
  // la reacción deja su propia traza (`copilot_reaction` con el resultado), ligada al id de la
  // reacción (la fila `reaction_yes/no` de arriba): la Bandeja › Copiloto la muestra plegada.
  await withTurnTrace(
    deps,
    { tenantId: job.tenantId, chat, member, requestId: job.messageId },
    async () => {
      let result = 'error'
      try {
        await applyVote(deps, { channel, chat, member, job, target, vote })
        // Estado en que quedó la propuesta (applied / failed / cancelled / pending si no se pudo).
        const after = await proposalBySummary(deps, job.tenantId, job.reaction?.mid ?? '')
        result = after?.status ?? 'unknown'
      } finally {
        await logStep(deps, {
          tenantId: job.tenantId,
          step: 'copilot_reaction',
          status: result === 'failed' || result === 'error' ? 'error' : 'ok',
          details: { vote, result, chat: chat.group ? 'grupo' : 'directo' },
        })
      }
    },
  )
  return true
}

/** SÍ / NO por el mismo camino que el escrito; la respuesta cita el resumen reaccionado. */
async function applyVote(
  deps: PipelineDeps,
  a: {
    channel: ResolvedChannel
    chat: CopilotChat
    member: ActionCtx['member']
    job: InboundJob
    target: ActionRow
    vote: 'yes' | 'no'
  },
) {
  const { chat, member, job, target } = a
  const tenantId = job.tenantId
  const now = deps.integrations.clock.now()
  const summary = (target.payload as { summary?: string }).summary ?? ''
  const say = (text: string) =>
    replyInChat(deps, a.channel, {
      tenantId,
      chat,
      to: job.replyTo,
      text,
      // Mensaje propio de la línea: WhatsApp pone a la línea como autor de la cita.
      quote: target.summaryMessageId
        ? { id: target.summaryMessageId, fromMe: true, text: summary }
        : undefined,
      member,
    })
  if (a.vote === 'no') {
    await closeProposal(deps, target.id, 'cancelled', 'cancelada por la persona (👎)', now)
    await say('Listo, no hice nada.')
    return
  }
  const info = await deps.data.withTenant(botCtx(tenantId), (tx) => tenantInfo(tx, tenantId))
  const sender = member.phone ? maskPhone(member.phone) : 'WhatsApp con número oculto'
  const ctx: ActionCtx = {
    deps,
    scope: await copilotScope(deps, tenantId, member, sender),
    member,
    channel: a.channel,
    chat,
    timezone: info?.settings.timezone ?? 'America/Bogota',
    now,
    requestId: job.messageId,
    refs: refsFrom(undefined),
    media: [],
  }
  await say(await confirmProposal(ctx, target))
}
