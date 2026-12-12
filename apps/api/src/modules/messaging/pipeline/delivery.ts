import { errorMessage } from '../../../integrations/http'
import { instagramImageUrl } from '../../../integrations/meta-messaging/jpeg'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { markDelivery, sendTextReliable } from '../outbound'
import { botCtx, insertMessage, logStep } from '../store'
import { extensionOf, type PipelineDeps, type PropertyMedia } from './shared'

// Envío: texto registrado con su estado de entrega, barrera de multimedia saliente y los topes del
// nodo Búsqueda (el tramo de fotos lo arma `media-batch.ts`).

/** Envía texto y lo registra como mensaje del asistente con su estado de entrega. */
export async function deliverText(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: {
    tenantId: string
    leadId: string
    conversationId: string
    phone: string
    to: string
    text: string
    tokens?: number
    /** `false` = sin tarjeta de vista previa del enlace. */
    linkPreview?: boolean
  },
) {
  const row = await deps.data.withTenant(botCtx(a.tenantId), (tx) =>
    insertMessage(tx, {
      tenantId: a.tenantId,
      conversationId: a.conversationId,
      leadId: a.leadId,
      role: 'assistant',
      content: a.text,
      deliveryStatus: 'pending',
      tokensUsed: a.tokens ?? 0,
      // vía por la que sale (la activa del número), como en los entrantes.
      channelId: channel.row.id,
    }),
  )
  const res = await sendTextReliable(deps, channel, {
    tenantId: a.tenantId,
    leadId: a.leadId,
    phone: a.phone,
    to: a.to,
    text: a.text,
    messageRowId: row.id,
    ...(a.linkPreview === false ? { opts: { linkPreview: false } } : {}),
  })
  await markDelivery(
    deps,
    row.id,
    res.ok ? 'sent' : res.queued ? 'pending' : 'failed',
    res.messageId,
  )
  return res
}

/**
 * Última barrera antes de entregar multimedia a un proveedor:
 *  - SEC-06: solo URLs del almacenamiento del PROPIO tenant o del seed (en su forma canónica) o
 *    externas que pasan la protección SSRF; lo demás se descarta y queda en el monitor
 *    (`send_media` / `blocked`, `media_url_not_allowed`).
 *  - si el canal solo acepta ciertos formatos (Instagram: JPEG/PNG), las fotos WebP del
 *    storage se cambian por su versión JPEG (al vuelo, con caché). Si no se puede, la URL se
 *    deja igual: el envío la salta y el cliente recibe el enlace de la ficha.
 */
export async function safeOutgoingMedia(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  a: { tenantId: string; phone: string; leadId: string; media: PropertyMedia[] },
): Promise<PropertyMedia[]> {
  const rejected: string[] = []
  const formats = channel.provider.capabilities.imageFormats
  const out: PropertyMedia[] = []
  for (const m of a.media) {
    const urls: string[] = []
    for (const raw of m.urls) {
      const check = deps.integrations.checkMediaUrl(raw, { tenantId: a.tenantId })
      if (!check.ok) {
        rejected.push(check.reason)
        continue
      }
      let url = check.url
      if (m.type === 'image' && formats && check.kind === 'storage') {
        if (!formats.includes(extensionOf(url))) {
          try {
            url =
              (await instagramImageUrl(
                { storage: deps.storage, ai: deps.integrations.ai },
                check.key,
              )) ?? url
          } catch (err) {
            deps.logger.warn({ err: errorMessage(err) }, 'no se pudo convertir la foto a JPEG')
          }
        }
      }
      urls.push(url)
    }
    if (urls.length) out.push({ ...m, urls })
  }
  if (rejected.length) {
    deps.logger.warn(
      { tenantId: a.tenantId, reasons: [...new Set(rejected)] },
      'multimedia descartada: URL fuera del almacenamiento del tenant (SEC-06)',
    )
    await logStep(deps, {
      tenantId: a.tenantId,
      phone: a.phone,
      leadId: a.leadId,
      step: 'send_media',
      status: 'blocked',
      details: {
        reason: 'media_url_not_allowed',
        count: rejected.length,
        reasons: [...new Set(rejected)],
      },
    })
  }
  return out
}

/** Topes de archivos del nodo Búsqueda: por propiedad y por turno. */
export interface MediaCaps {
  perProperty: number
  perTurn: number
}
