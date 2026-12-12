import type { MessageKind, MessageMedia } from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { messages } from '../../db/schema'
import { type JobQueue, MEDIA_JOB_NAMES } from '../../integrations/runtime'
import type { InboundMessage } from '../../integrations/whatsapp'
import { safeFileName } from '../../lib/file-name'
import type { MessageDetails } from '../messaging/rich-message'

/*
 * Mensaje entrante → columnas ricas: tipo, multimedia (con su archivo ya guardado por
 * `processMedia`), ubicación, contactos y cita. La multimedia queda `processing` y la prepara el
 * servicio `media` (cola `media-message`): vista previa de HEIC, audio AAC para Safari, onda,
 * póster y duración. Si el servicio no corre, la burbuja usa el original.
 */

type Job = Omit<InboundMessage, 'timestamp'>

/** Datos del archivo descargado (los arma `processMedia`). */
export interface StoredInboundMedia {
  url: string
  mime: string
  size: number
}

export function inboundKind(job: Job): MessageKind {
  switch (job.type) {
    case 'image':
      return 'image'
    case 'sticker':
      return 'sticker'
    case 'audio':
      return job.mediaRef?.voice ? 'voice' : 'audio'
    case 'video':
      return 'video'
    case 'document':
      return 'document'
    case 'location':
      return 'location'
    default:
      return job.contacts?.length ? 'contact' : job.type === 'unknown' ? 'unsupported' : 'text'
  }
}

export function inboundMedia(
  job: Job,
  stored: StoredInboundMedia | null,
  transcript: string | null,
  /** descripción de la imagen o resumen del documento (solo para el equipo). */
  aiSummary: string | null = null,
): MessageMedia | null {
  if (!stored) return null
  const kind = inboundKind(job)
  return {
    url: stored.url,
    mime: stored.mime,
    size: stored.size,
    name: kind === 'document' ? safeFileName(job.mediaRef?.filename ?? null, 200) : null,
    width: null,
    height: null,
    durationMs: null,
    previewUrl: null,
    thumbUrl: null,
    posterUrl: null,
    playUrl: null,
    waveform: null,
    animated: false,
    voice: kind === 'voice',
    caption: (job.mediaRef?.caption ?? '').trim().slice(0, 4096) || null,
    transcript: transcript?.trim().slice(0, 4096) || null,
    ...(aiSummary?.trim() ? { aiSummary: aiSummary.trim().slice(0, 2000) } : {}),
    // Los documentos no necesitan procesamiento.
    status: kind === 'document' ? 'ready' : 'processing',
  }
}

export function inboundDetails(job: Job): MessageDetails | null {
  const d: MessageDetails = {}
  if (job.location && Number.isFinite(job.location.latitude)) {
    d.location = {
      latitude: job.location.latitude,
      longitude: job.location.longitude,
      name: job.locationName?.slice(0, 200) ?? null,
      address: job.locationAddress?.slice(0, 300) ?? null,
    }
  }
  if (job.contacts?.length) d.contacts = job.contacts
  if (job.quotedText) d.quotedPreview = job.quotedText.slice(0, 200)
  return Object.keys(d).length ? d : null
}

/** Mensaje citado por su id en el proveedor (misma conversación). */
export async function resolveQuoted(
  tx: Tx,
  conversationId: string,
  externalId: string | null | undefined,
): Promise<string | null> {
  if (!externalId) return null
  const [row] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(eq(messages.conversationId, conversationId), eq(messages.whatsappMessageId, externalId)),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return row?.id ?? null
}

/** Columnas ricas para `insertMessage` (`extra`). */
export async function inboundRichColumns(
  tx: Tx,
  conversationId: string,
  job: Job,
  media: MessageMedia | null,
) {
  return {
    kind: inboundKind(job),
    media,
    details: inboundDetails(job),
    replyToId: await resolveQuoted(tx, conversationId, job.quotedId),
    replyToExternalId: job.quotedId ?? null,
  }
}

/** Encola la preparación de la multimedia (solo lo que la necesita). */
export async function enqueueMessageMedia(
  queue: Pick<JobQueue, 'send'>,
  tenantId: string,
  messageId: string,
  media: MessageMedia | null,
): Promise<void> {
  if (media?.status !== 'processing') return
  await queue.send(MEDIA_JOB_NAMES.message, { tenantId, messageId }, { singletonKey: messageId })
}
