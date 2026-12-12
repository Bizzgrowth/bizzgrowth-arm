import { and, eq, inArray, isNull, lt } from 'drizzle-orm'
import { copilotMedia, propertyMedia } from '../../db/schema'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { resolveChannel } from '../whatsapp/channels'
import { reportFailure } from './errors'
import { bold } from './format'
import { replyInChat } from './store'

/*
 * RESULTADO DE LAS FOTOS que entraron por el copiloto. El servicio `media` procesa y modera
 * cada foto DESPUÉS de confirmada (como una subida del panel). Este trabajo (cada minuto) revisa las
 * de `copilot_media` ya terminadas: si la moderación la marcó como inadecuada (no se publica) o no
 * se pudo procesar, avisa a la persona en el chat de origen (código `photo_moderated` /
 * `photo_rejected`). Las publicadas sin problema solo se marcan. Lo que lleve más de 2 días sin
 * resultado se deja de vigilar.
 */

const GIVE_UP_MS = 2 * 86_400_000

type Row = {
  mediaId: string
  tenantId: string
  chat: string
  memberName: string | null
  propertyTitle: string
  position: number
  status: string
  moderation: string | null
  blocks: boolean
  error: string | null
}

const isModerated = (r: Row) => r.moderation === 'rejected' || r.blocks

export async function notifyPhotoResults(deps: PipelineDeps, now: Date): Promise<number> {
  const rows: Row[] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          mediaId: copilotMedia.mediaId,
          tenantId: copilotMedia.tenantId,
          chat: copilotMedia.chat,
          memberName: copilotMedia.memberName,
          propertyTitle: copilotMedia.propertyTitle,
          position: copilotMedia.position,
          status: propertyMedia.status,
          moderation: propertyMedia.moderationStatus,
          blocks: propertyMedia.blocksPublication,
          error: propertyMedia.error,
        })
        .from(copilotMedia)
        .innerJoin(propertyMedia, eq(propertyMedia.id, copilotMedia.mediaId))
        .where(
          and(isNull(copilotMedia.notifiedAt), inArray(propertyMedia.status, ['ready', 'failed'])),
        )
        .limit(200),
    { readOnly: true },
  )
  // Por chat: un solo mensaje con todas las fotos que no quedaron publicadas.
  const byChat = new Map<string, Row[]>()
  for (const r of rows.filter((x) => isModerated(x) || x.status === 'failed')) {
    const key = `${r.tenantId}|${r.chat}`
    byChat.set(key, [...(byChat.get(key) ?? []), r])
  }
  for (const list of byChat.values()) {
    const first = list[0]
    if (!first) continue
    const lines = list.map((r) =>
      isModerated(r)
        ? `La foto ${r.position} del ${bold(r.propertyTitle)} no se publicó: el filtro de imágenes la marcó como inadecuada.`
        : `La foto ${r.position} del ${bold(r.propertyTitle)} no se pudo procesar${r.error ? `: ${r.error}` : ''}.`,
    )
    for (const r of list) {
      await reportFailure(
        deps,
        r.tenantId,
        { code: isModerated(r) ? 'photo_moderated' : 'photo_rejected', message: '' },
        { stage: 'media_result', photo: r.position },
      )
    }
    const channel = await resolveChannel(deps, first.tenantId, {
      channelType: 'whatsapp',
      requireGroups: true,
    })
    if (channel) {
      const who = first.memberName ? `${first.memberName.split(/\s+/)[0]}, ` : ''
      await replyInChat(deps, channel, {
        tenantId: first.tenantId,
        chat: { chat: first.chat, group: first.chat.endsWith('@g.us') },
        to: first.chat,
        text: `⚠️ ${who}${lines.join('\n')}\nPuedes reemplazarla mandándome otra foto.`,
      })
    }
  }
  const done = rows.map((r) => r.mediaId)
  await deps.data.withSystem(async (tx) => {
    if (done.length) {
      await tx
        .update(copilotMedia)
        .set({ notifiedAt: now })
        .where(inArray(copilotMedia.mediaId, done))
    }
    // Sin resultado en 2 días (descartada, borrada a mano…): se deja de vigilar.
    await tx
      .update(copilotMedia)
      .set({ notifiedAt: now })
      .where(
        and(
          isNull(copilotMedia.notifiedAt),
          lt(copilotMedia.createdAt, new Date(now.getTime() - GIVE_UP_MS)),
        ),
      )
  })
  return byChat.size
}
