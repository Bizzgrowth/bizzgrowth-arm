import { and, eq, lt } from 'drizzle-orm'
import { copilotMembers, copilotMessages, copilotVideos, properties } from '../../db/schema'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { resolveChannel } from '../whatsapp/channels'
import { reportFailure } from './errors'
import { bold } from './format'
import { replyInChat } from './store'

/*
 * ENTREGA del video para estados / reels. El servicio `media` avisa por la cola
 * `copilot-video-done` ({videoId, tenantId, ok, sizeBytes, durationMs, error}); aquí se envía al
 * MISMO chat del pedido, por la misma línea, con un pie corto, y se deja en la bitácora del chat.
 * Si no salió: un mensaje claro (no cuenta para el tope). Lo que siga encolado a los 15 minutos
 * (servicio caído, reintentos agotados) se vence en el barrido de cada minuto con el mismo aviso.
 * Idempotente: solo se entrega una fila que siga `queued`.
 */

export const VIDEO_GIVE_UP_MINUTES = 15

export interface VideoDone {
  videoId: string
  tenantId: string
  ok: boolean
  sizeBytes?: number
  durationMs?: number
  error?: string
}

export function parseVideoDone(d: Record<string, unknown>): VideoDone | null {
  if (typeof d.videoId !== 'string' || typeof d.tenantId !== 'string') return null
  return {
    videoId: d.videoId,
    tenantId: d.tenantId,
    ok: d.ok === true,
    ...(typeof d.sizeBytes === 'number' ? { sizeBytes: d.sizeBytes } : {}),
    ...(typeof d.durationMs === 'number' ? { durationMs: d.durationMs } : {}),
    ...(typeof d.error === 'string' ? { error: d.error.slice(0, 300) } : {}),
  }
}

type Row = typeof copilotVideos.$inferSelect & { title: string | null; memberName: string | null }

async function loadQueued(deps: PipelineDeps, done: VideoDone): Promise<Row | null> {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ v: copilotVideos, title: properties.title, memberName: copilotMembers.name })
        .from(copilotVideos)
        .leftJoin(properties, eq(properties.id, copilotVideos.propertyId))
        .leftJoin(copilotMembers, eq(copilotMembers.id, copilotVideos.memberId))
        .where(
          and(
            eq(copilotVideos.id, done.videoId),
            eq(copilotVideos.tenantId, done.tenantId),
            eq(copilotVideos.status, 'queued'),
          ),
        ),
    { readOnly: true },
  )
  return row ? { ...row.v, title: row.title, memberName: row.memberName } : null
}

const firstName = (row: Row) => (row.memberName ? row.memberName.split(/\s+/)[0] : null)
const isGroup = (row: Row) => row.chat.endsWith('@g.us')

async function finish(
  deps: PipelineDeps,
  row: Row,
  set: Partial<typeof copilotVideos.$inferInsert>,
) {
  await deps.data.withSystem((tx) =>
    tx
      .update(copilotVideos)
      .set({ ...set, finishedAt: deps.integrations.clock.now() })
      .where(and(eq(copilotVideos.id, row.id), eq(copilotVideos.status, 'queued'))),
  )
}

/** Avisa en el chat que el video no salió (y deja la falla en el monitor). */
async function tellFailure(deps: PipelineDeps, row: Row, reason: string) {
  await finish(deps, row, { status: 'failed', error: reason.slice(0, 500) })
  await reportFailure(
    deps,
    row.tenantId,
    { code: 'video_failed', message: '' },
    { stage: 'video', videoId: row.id },
  )
  const channel = await resolveChannel(deps, row.tenantId, { channelId: row.channelId })
  if (!channel) return
  const who = isGroup(row) && firstName(row) ? `${firstName(row)}, ` : ''
  await replyInChat(deps, channel, {
    tenantId: row.tenantId,
    chat: { chat: row.chat, group: isGroup(row) },
    to: row.replyTo,
    text: `⚠️ ${who}el video de ${bold(row.title ?? 'la publicación')} no salió. ${reason} No se descontó de tu cupo; pídemelo de nuevo en unos minutos.`,
    member: row.memberId ? { id: row.memberId } : null,
  })
}

/** Trabajo `copilot-video-done`: envía el video listo (o el motivo) al chat del pedido. */
export async function deliverVideo(deps: PipelineDeps, done: VideoDone): Promise<void> {
  const row = await loadQueued(deps, done)
  if (!row) return
  if (!done.ok) {
    await tellFailure(deps, row, done.error ?? 'El servicio de video no respondió.')
    return
  }
  const channel = await resolveChannel(deps, row.tenantId, { channelId: row.channelId })
  if (!channel) {
    await finish(deps, row, { status: 'failed', error: 'Sin línea de WhatsApp conectada' })
    return
  }
  const seconds = Math.round((done.durationMs ?? 0) / 1000)
  const who = isGroup(row) && firstName(row) ? `${firstName(row)}, aquí` : 'Aquí'
  const caption = `🎬 ${who} está el video de ${row.title ?? 'la publicación'}${seconds ? ` (${seconds} s)` : ''}: vertical, listo para tu estado o un reel.`
  try {
    const sent = await channel.provider.sendMedia(row.replyTo, {
      url: deps.storage.urlFor(row.storageKey),
      type: 'video',
      caption,
      mimeType: 'video/mp4',
      filename: 'video-para-estados.mp4',
    })
    await finish(deps, row, {
      status: 'sent',
      messageId: sent.messageId ?? null,
      sizeBytes: done.sizeBytes ?? null,
      durationMs: done.durationMs ?? null,
    })
    await deps.data.withSystem((tx) =>
      tx.insert(copilotMessages).values({
        tenantId: row.tenantId,
        chat: row.chat,
        channelId: channel.row.id,
        direction: 'out',
        memberId: row.memberId,
        providerMessageId: sent.messageId ?? null,
        // burbuja de video en Bandeja › Copiloto; la IA lo recuerda por la memoria.
        text: null,
        memoryText: caption,
        attachment: {
          type: 'video',
          url: deps.storage.urlFor(row.storageKey),
          caption,
          durationMs: done.durationMs ?? null,
          size: done.sizeBytes ?? null,
        },
        status: 'sent',
        createdAt: deps.integrations.clock.now(),
      }),
    )
  } catch (err) {
    deps.logger.warn({ err: String(err), videoId: row.id }, 'copiloto: el video no se envió')
    await tellFailure(deps, row, 'WhatsApp no aceptó el envío del video.')
  }
}

/** Barrido (cada minuto): lo que sigue encolado pasado el plazo se da por perdido y se avisa. */
export async function expireStaleVideos(deps: PipelineDeps, now: Date): Promise<number> {
  const limit = new Date(now.getTime() - VIDEO_GIVE_UP_MINUTES * 60_000)
  const stale = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: copilotVideos.id, tenantId: copilotVideos.tenantId })
        .from(copilotVideos)
        .where(and(eq(copilotVideos.status, 'queued'), lt(copilotVideos.createdAt, limit)))
        .limit(50),
    { readOnly: true },
  )
  for (const s of stale) {
    const row = await loadQueued(deps, { videoId: s.id, tenantId: s.tenantId, ok: false })
    if (row) await tellFailure(deps, row, 'El servicio de video tardó demasiado.')
  }
  return stale.length
}
