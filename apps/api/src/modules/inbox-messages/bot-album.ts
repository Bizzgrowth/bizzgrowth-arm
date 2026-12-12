import type { MessageMedia } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import { errorMessage } from '../../integrations/http'
import type { OutboundMedia } from '../../integrations/whatsapp'
import { botCtx, insertMessage } from '../messaging/store'

/*
 * las fotos y videos que el ASISTENTE envía (álbum de una propiedad) quedan como mensajes
 * de la conversación, para que la Bandeja los muestre como WhatsApp (agrupados en cuadrícula). Son
 * archivos PÚBLICOS de propiedades (no se firman). El texto (`[Foto enviada]`) es corto para no
 * ensuciar la memoria del asistente. Un fallo al registrarlo no afecta el envío.
 */

export interface SentAlbumItem {
  item: OutboundMedia
  messageId: string | null
}

const blankMedia = (url: string, mime: string): MessageMedia => ({
  url,
  mime,
  size: null,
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
  voice: false,
  caption: null,
  transcript: null,
  status: 'ready',
})

export async function recordBotAlbum(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  a: {
    tenantId: string
    conversationId: string
    leadId: string
    channelId: string
    items: SentAlbumItem[]
  },
): Promise<void> {
  if (a.items.length === 0) return
  try {
    await deps.data.withTenant(botCtx(a.tenantId), async (tx) => {
      for (const { item, messageId } of a.items) {
        const video = item.type === 'video'
        await insertMessage(tx, {
          tenantId: a.tenantId,
          conversationId: a.conversationId,
          leadId: a.leadId,
          role: 'assistant',
          content: video ? '[Video enviado]' : '[Foto enviada]',
          whatsappMessageId: messageId,
          deliveryStatus: 'sent',
          channelId: a.channelId,
          mediaUrl: item.url,
          mediaType: video ? 'video' : 'image',
          extra: {
            kind: video ? 'video' : 'image',
            // con su pie (el primero del álbum): lo que el cliente vio y lo que trae el eco.
            media: {
              ...blankMedia(item.url, item.mimeType ?? (video ? 'video/mp4' : 'image/jpeg')),
              caption: item.caption?.trim() || null,
            },
          },
        })
      }
    })
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err) }, 'no se pudo registrar el álbum enviado')
  }
}
