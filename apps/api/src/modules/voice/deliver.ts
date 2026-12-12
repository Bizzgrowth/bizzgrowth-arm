import { randomUUID } from 'node:crypto'
import type { MessageMedia } from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import { messages } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import type { AlertDeps } from '../ai-alerts/deliver'
import { enqueueMessageMedia } from '../inbox-messages/inbound'
import { markDelivery, type SendOutcome } from '../messaging/outbound'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { botCtx, insertMessage, logStep } from '../messaging/store'
import type { ResolvedChannel } from '../whatsapp/channels'
import { reportVoiceFailure } from './alert'
import { assignVoice } from './assign'
import { elevenLabsKey, loadVoiceConfig } from './config'
import { rollOf, shouldSpeak } from './rules'
import { speakReply } from './speak'

/*
 * Envío de la respuesta del Empleado IA como NOTA DE VOZ (PTT) por WhatsApp.
 *
 * `deliverVoiceReply` devuelve `null` cuando NO corresponde hablar (voz apagada, sin clave, no toca
 * por la regla, canal sin soporte, nada hablable) o cuando falla (ElevenLabs sin saldo/caído, el
 * envío del audio): el llamador entonces envía el TEXTO normal, así el cliente nunca se queda sin
 * respuesta; el fallo avisa al equipo una vez al día. Si habla, el audio queda en la conversación
 * como mensaje saliente de tipo nota de voz con su transcripción como `content` (la memoria de la
 * IA usa el texto) y, si algo no se puede hablar (listas, enlaces, precios, datos de cita) o no
 * cupo, sale después como texto aparte.
 */

const VOICE_PROVIDERS = new Set(['evolution', 'meta'])

export interface VoiceReplyArgs {
  tenantId: string
  leadId: string
  conversationId: string
  phone: string
  to: string
  text: string
  tokens?: number
  /** Inyectable en pruebas: elige el índice de la voz al azar. */
  pick?: (n: number) => number
}

/** ¿El último mensaje del cliente fue un audio / nota de voz? Devuelve también su id (semilla). */
async function lastCustomerMessage(deps: PipelineDeps, a: VoiceReplyArgs) {
  const [row] = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    tx
      .select({ id: messages.id, kind: messages.kind, mediaType: messages.mediaType })
      .from(messages)
      .where(and(eq(messages.conversationId, a.conversationId), eq(messages.role, 'user')))
      .orderBy(desc(messages.createdAt))
      .limit(1),
  )
  return {
    id: row?.id ?? a.conversationId,
    audio: row?.kind === 'voice' || row?.kind === 'audio' || row?.mediaType === 'audio',
  }
}

export async function deliverVoiceReply(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: VoiceReplyArgs,
  sendText: (text: string) => Promise<SendOutcome>,
): Promise<SendOutcome | null> {
  const provider = channel.row.provider
  if (!VOICE_PROVIDERS.has(provider) || !deps.storage.configured) return null
  const { config } = await loadVoiceConfig(deps, a.tenantId)
  if (!config.enabled || config.trigger === 'off' || config.voices.length === 0) return null
  const key = await elevenLabsKey(deps, a.tenantId)
  if (!key) return null
  const last = await lastCustomerMessage(deps, a)
  if (
    !shouldSpeak(config, {
      inboundAudio: last.audio,
      roll: rollOf(`${a.conversationId}:${last.id}`),
    })
  ) {
    return null
  }
  const voice = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    assignVoice(tx, { tenantId: a.tenantId, leadId: a.leadId, config, pick: a.pick }),
  )
  const spoken = await speakReply(
    { fetch: deps.integrations.fetch, sleep: deps.integrations.sleep },
    { key, config, voice, text: a.text },
  )
  if (!spoken.ok) {
    if (spoken.reason === 'error') {
      await logStep(deps, {
        tenantId: a.tenantId,
        phone: a.phone,
        leadId: a.leadId,
        step: 'send_whatsapp',
        status: 'error',
        details: { voice: true, error: spoken.code },
      })
      await reportVoiceFailure(deps as AlertDeps, a.tenantId, spoken.code)
    }
    return null
  }
  // Meta exige OGG/Opus: si ElevenLabs no lo entregó en OGG, texto (Evolution lo convierte él).
  if (provider === 'meta' && !spoken.audio.ogg) return null

  const stored = await deps.storage.put(
    `${a.tenantId}/whatsapp/out/${randomUUID()}.ogg`,
    spoken.audio.data,
    spoken.audio.mime,
  )
  const url = deps.integrations.absoluteUrl(stored.url)
  let messageId: string | null = null
  let sent = false
  for (let attempt = 0; attempt < 2 && !sent; attempt++) {
    try {
      const res = await channel.provider.sendMedia(a.to, {
        url,
        type: 'audio',
        voice: true,
        mimeType: spoken.audio.mime,
      })
      messageId = res.messageId
      sent = true
    } catch (err) {
      deps.logger.warn({ err: errorMessage(err) }, 'no se pudo enviar la nota de voz')
      if (attempt === 0) await deps.integrations.sleep(1000)
    }
  }
  if (!sent) return null

  const media: MessageMedia = {
    url: stored.url,
    mime: spoken.audio.mime,
    size: spoken.audio.data.byteLength,
    name: null,
    width: null,
    height: null,
    durationMs: null,
    previewUrl: null,
    thumbUrl: null,
    posterUrl: null,
    playUrl: null,
    waveform: null,
    animated: false,
    voice: true,
    caption: null,
    transcript: spoken.split.spoken,
    sendUrl: null,
    status: 'processing',
  }
  const row = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    insertMessage(tx, {
      tenantId: a.tenantId,
      conversationId: a.conversationId,
      leadId: a.leadId,
      role: 'assistant',
      // La memoria de la IA lee el texto: la transcripción de lo que dijo el audio.
      content: spoken.split.spoken,
      whatsappMessageId: messageId,
      deliveryStatus: 'sent',
      tokensUsed: a.tokens ?? 0,
      channelId: channel.row.id,
      mediaUrl: stored.url,
      mediaType: 'audio',
      extra: { kind: 'voice', media },
    }),
  )
  await markDelivery(deps, row.id, 'sent', messageId, channel.row.id)
  await enqueueMessageMedia(deps.integrations.queue, a.tenantId, row.id, media)
  await logStep(deps, {
    tenantId: a.tenantId,
    phone: a.phone,
    leadId: a.leadId,
    step: 'send_whatsapp',
    status: 'ok',
    details: {
      voice: true,
      voice_name: voice.name,
      chars: spoken.split.spoken.length,
      rest_chars: spoken.split.rest.length,
      model: config.model,
    },
  })
  if (spoken.split.rest.trim()) return sendText(spoken.split.rest.trim())
  return { ok: true, messageId, queued: false }
}
