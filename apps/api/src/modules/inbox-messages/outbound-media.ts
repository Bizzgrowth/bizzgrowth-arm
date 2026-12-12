import type { MessagingProvider } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { messages } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import {
  type MediaKind,
  ProviderError,
  type ProviderMessageRef,
  type SendOptions,
  type SendResult,
} from '../../integrations/whatsapp'
import { createMediaSigner, mediaSigningSecret } from '../../lib/media-access'
import { participantJid, readAuthor } from '../inbox-groups/author'
import { markDelivery } from '../messaging/outbound'
import { readMedia } from '../messaging/rich-message'
import { botCtx } from '../messaging/store'
import type { ResolvedChannel } from '../whatsapp/channels'

/*
 * Envío de un adjunto del CRM por la vía de la conversación:
 *  - Espera a que el servicio `media` termine lo que la vía necesita (nota de voz OGG/Opus, foto
 *    HEIC → JPEG, video MOV → MP4): si aún está `processing`, lanza `MediaNotReady` y el outbox
 *    reintenta (5 s, 10 s, 20 s…). Evolution convierte la nota de voz él mismo (`encoding`): no
 *    espera por eso.
 *  - Evolution y Meta reciben el archivo por el servidor (base64 / subida a Meta). Twilio,
 *    Instagram y Messenger solo aceptan un ENLACE: se les da una URL firmada absoluta que vence
 *    sola (el archivo sigue siendo privado).
 *  - Respuesta citada: la referencia del mensaje citado en el proveedor.
 */

type Deps = Pick<AppDeps, 'data' | 'env'>
type MessageRow = typeof messages.$inferSelect

export class MediaNotReady extends Error {
  constructor() {
    super('la multimedia del adjunto aún se está preparando')
    this.name = 'MediaNotReady'
  }
}

/** Plazo máximo esperando la conversión antes de darlo por fallido. */
export const MEDIA_WAIT_MS = 10 * 60_000

const LINK_ONLY = new Set<MessagingProvider>(['twilio', 'instagram', 'messenger'])

/** URL que el proveedor puede descargar (firmada y absoluta) para los que solo aceptan enlace. */
export function providerMediaUrl(deps: Deps, provider: MessagingProvider, url: string): string {
  if (!LINK_ONLY.has(provider) || !url.startsWith('/media/')) return url
  const key = url.slice('/media/'.length)
  const signer = createMediaSigner(mediaSigningSecret(deps.env), 6 * 3600)
  return `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}${url}?${signer.query(key)}`
}

/** Referencia del mensaje citado (si existe y ya tiene id en el proveedor). */
export async function replyRefOf(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  msg: MessageRow,
): Promise<ProviderMessageRef | undefined> {
  if (!msg.replyToId) return undefined
  const [q] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .select({
        id: messages.whatsappMessageId,
        role: messages.role,
        content: messages.content,
        author: messages.author,
      })
      .from(messages)
      .where(eq(messages.id, msg.replyToId ?? '')),
  )
  if (!q?.id) return undefined
  const ref: ProviderMessageRef = {
    id: q.id,
    fromMe: q.role !== 'user',
    text: q.content.slice(0, 500),
  }
  // en un GRUPO WhatsApp exige el autor del citado (si no, la cita llega vacía).
  const participant = participantJid(readAuthor(q.author))
  return participant ? { ...ref, participant } : ref
}

const TYPE: Record<string, MediaKind> = {
  image: 'image',
  sticker: 'image',
  video: 'video',
  audio: 'audio',
  voice: 'audio',
  document: 'document',
}

/**
 * Envía el adjunto. Devuelve null si el mensaje no tiene multimedia (lo envía el texto normal).
 * Lanza `MediaNotReady` mientras se prepara.
 */
export async function sendAttachment(
  deps: Deps,
  channel: ResolvedChannel,
  a: { msg: MessageRow; to: string; opts?: SendOptions; now: Date },
): Promise<SendResult | null> {
  const media = readMedia(a.msg)
  if (!a.msg.media || !media) return null
  const provider = channel.row.provider as MessagingProvider
  const voice = a.msg.kind === 'voice'
  const evolutionVoice = voice && provider === 'evolution'
  if (media.status === 'failed') throw new Error('no se pudo preparar el archivo para enviarlo')
  if (media.status === 'processing' && !evolutionVoice) {
    if (a.now.getTime() - a.msg.createdAt.getTime() > MEDIA_WAIT_MS) {
      throw new Error('el archivo tardó demasiado en prepararse')
    }
    throw new MediaNotReady()
  }
  // Nota de voz: OGG/Opus para WhatsApp (Meta/Twilio); Instagram/Messenger no tienen nota de voz
  // y aceptan AAC/M4A (la versión `playUrl`).
  const chosen = evolutionVoice
    ? media.url
    : voice && (provider === 'instagram' || provider === 'messenger')
      ? (media.playUrl ?? media.url)
      : (media.sendUrl ?? media.url)
  const type = TYPE[a.msg.kind ?? ''] ?? 'document'
  return channel.provider.sendMedia(
    a.to,
    {
      url: providerMediaUrl(deps, provider, chosen),
      type,
      ...(media.caption ? { caption: media.caption } : {}),
      ...(media.name ? { filename: media.name } : {}),
      mimeType: chosen === media.url ? media.mime : undefined,
      voice: voice && (provider === 'evolution' || provider === 'meta' || provider === 'twilio'),
    },
    a.opts,
  )
}

/**
 * Envía el adjunto y deja el estado de entrega. `MediaNotReady` y las fallas transitorias del
 * proveedor se relanzan (el outbox reintenta); lo definitivo queda `failed` con una nota.
 */
export async function deliverAttachment(
  deps: Deps & Pick<AppDeps, 'logger'>,
  channel: ResolvedChannel,
  a: {
    msg: MessageRow
    to: string
    opts?: SendOptions
    now: Date
    note: (text: string) => Promise<unknown>
  },
): Promise<void> {
  try {
    const res = await sendAttachment(deps, channel, a)
    await markDelivery(deps, a.msg.id, 'sent', res?.messageId ?? null, channel.row.id)
  } catch (err) {
    if (err instanceof MediaNotReady) throw err
    if (err instanceof ProviderError && err.retryable) throw err
    deps.logger.warn({ err: errorMessage(err) }, 'adjunto no enviado')
    await markDelivery(deps, a.msg.id, 'failed', null, channel.row.id)
    await a.note('El canal no aceptó el archivo (formato o tamaño). Prueba con otro archivo.')
  }
}
