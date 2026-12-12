import { COPILOT_PROPOSAL_MINUTES, PROPERTY_MAX_IMAGES } from '@inmobiliaria/contracts'
import type { InboundJob, PipelineDeps } from '../messaging/pipeline/shared'
import type { ResolvedChannel } from '../whatsapp/channels'
import type { PreparedOp } from './actions/types'
import { loadConfirmConfig } from './confirm-emojis'
import { CONFIRM_HINT } from './format'
import type { CopilotChat, MemberRow } from './gate'
import { type ProposalPayload, pendingOf, replaceProposal, setSummaryMessage } from './proposals'
import { COPILOT_ALBUM_MINUTES, type MediaRef, quoteOf, replyInChat } from './store'

/*
 * ÁLBUM que sigue llegando DESPUÉS del pedido. WhatsApp manda un álbum como mensajes
 * separados y el pie (con la mención) suele venir en la primera foto: las demás llegan segundos
 * después, sin mención. Si la persona tiene una propuesta con fotos creada en los últimos
 * `COPILOT_ALBUM_MINUTES`, la foto se suma a ESA propuesta y su resumen se edita en el mismo
 * mensaje (o se reenvía si WhatsApp no deja editarlo). Devuelve true si la sumó.
 */

const PHOTO_LINE = /(agregar |por )(\d+)( al final)?/

export async function attachToPending(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: { chat: CopilotChat; member: MemberRow; job: InboundJob; media: MediaRef },
): Promise<boolean> {
  const now = deps.integrations.clock.now()
  const pending = await pendingOf(deps, a.job.tenantId, a.chat.chat, a.member.id)
  if (!pending) return false
  // Cuándo se armó (o corrigió) la propuesta, con el reloj de la API: vence a los 10 min.
  const savedAt = pending.expiresAt.getTime() - COPILOT_PROPOSAL_MINUTES * 60_000
  if (now.getTime() - savedAt > COPILOT_ALBUM_MINUTES * 60_000) return false
  const payload = pending.payload as ProposalPayload
  const op = payload.ops.find((o) => o.kind === 'add_photos')
  if (!op) return false
  const media = [...(op.payload.media as MediaRef[]), a.media]
  if (media.length > PROPERTY_MAX_IMAGES) return false
  const ops: PreparedOp[] = payload.ops.map((o) =>
    o === op
      ? {
          ...o,
          payload: { ...o.payload, media },
          summary: o.summary.map((l) => l.replace(PHOTO_LINE, `$1${media.length}$3`)),
        }
      : o,
  )
  const summary = ops.flatMap((o) => o.summary).join('\n')
  const emojis = await loadConfirmConfig(deps, a.job.tenantId)
  const text = `${summary}\n\n${CONFIRM_HINT(COPILOT_PROPOSAL_MINUTES, a.chat.group, emojis)}`
  // el historial es de solo agregar: la propuesta con la foto nueva es OTRA fila.
  const next = await replaceProposal(deps, pending, { ...payload, ops, summary }, now)
  if (!next) return false
  const target = pending.summaryMessageId
  const edit = channel.provider.editMessage
  const edited =
    target && edit
      ? await edit
          .call(channel.provider, a.job.replyTo, { id: target, fromMe: true }, text)
          .then(() => true)
          .catch(() => false)
      : false
  if (!edited) {
    const id = await replyInChat(deps, channel, {
      tenantId: a.job.tenantId,
      chat: a.chat,
      to: a.job.replyTo,
      text,
      quote: quoteOf(a.job),
      member: a.member,
    })
    await setSummaryMessage(deps, next.id, id)
  }
  return true
}
