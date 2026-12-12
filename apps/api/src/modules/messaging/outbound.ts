import { and, eq, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { messages, pendingMessages } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import {
  type OutboundMedia,
  ProviderError,
  type ProviderErrorCode,
  type SendOptions,
} from '../../integrations/whatsapp'
import { publishEvent } from '../../realtime/hub'
import type { ResolvedChannel } from '../whatsapp/channels'
import { automationFor } from './automations'

/*
 * Envío confiable de texto por WhatsApp:
 *   3 reintentos inmediatos (0,5 / 1 / 2 s, como el bot v1) → si sigue fallando, cola
 *   `pending_messages` con backoff 1/2/4/8/16 min y máx. `retry_queue.max_retries` (5) → `dead`.
 * Errores definitivos (destinatario inválido, operación no soportada) no se encolan.
 */

export type OutboundDeps = Pick<AppDeps, 'data' | 'logger' | 'integrations'>

export const INLINE_RETRY_DELAYS_MS = [500, 1000, 2000]
/** Prefijo de `pending_messages.whatsapp_message_id` cuando referencia la fila de `messages`. */
export const DB_MESSAGE_REF = 'db:'

function isPermanent(err: unknown): boolean {
  return (
    err instanceof ProviderError &&
    ['invalid_recipient', 'unsupported', 'not_configured', 'outside_window'].includes(err.code)
  )
}

export interface SendTextArgs {
  tenantId: string
  leadId: string | null
  /** Contacto del lead (E.164 o IGSID/PSID) y dirección de envío del proveedor. */
  phone: string
  to: string
  text: string
  /** Fila de `messages` que representa este envío (para actualizar su estado al reintentar). */
  messageRowId?: string | null
  /** Instagram/Messenger: respuesta humana fuera de 24 h (etiqueta HUMAN_AGENT). */
  opts?: SendOptions
}

export interface SendOutcome {
  ok: boolean
  messageId: string | null
  queued: boolean
  error?: string
  /** Código del proveedor cuando falló (p. ej. `outside_window`). */
  code?: ProviderErrorCode
}

export async function sendTextReliable(
  deps: OutboundDeps,
  channel: ResolvedChannel,
  args: SendTextArgs,
): Promise<SendOutcome> {
  let lastError: unknown = null
  for (let attempt = 0; attempt <= INLINE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await channel.provider.sendText(args.to, args.text, args.opts)
      return { ok: true, messageId: res.messageId, queued: false }
    } catch (err) {
      lastError = err
      if (isPermanent(err)) break
      const delay = INLINE_RETRY_DELAYS_MS[attempt]
      if (delay !== undefined) await deps.integrations.sleep(delay)
    }
  }
  const error = errorMessage(lastError)
  const code = lastError instanceof ProviderError ? lastError.code : undefined
  if (isPermanent(lastError)) return { ok: false, messageId: null, queued: false, error, code }
  await enqueuePending(deps, channel, args, error)
  return { ok: false, messageId: null, queued: true, error }
}

export async function enqueuePending(
  deps: OutboundDeps,
  channel: ResolvedChannel,
  args: SendTextArgs,
  error: string,
  failureType: 'send_whatsapp' | 'log_conversation' | 'both' = 'send_whatsapp',
) {
  const now = deps.integrations.clock.now()
  await deps.data.withSystem(async (tx) => {
    const { config } = await automationFor(tx, args.tenantId, 'retry_queue')
    await tx.insert(pendingMessages).values({
      tenantId: args.tenantId,
      leadId: args.leadId,
      channelId: channel.row.id,
      phone: args.phone,
      phoneRaw: args.to,
      instance: channel.row.externalId ?? channel.row.id,
      role: 'assistant',
      content: args.text,
      whatsappMessageId: args.messageRowId ? `${DB_MESSAGE_REF}${args.messageRowId}` : null,
      failureType,
      maxRetries: config.max_retries,
      lastError: error.slice(0, 500),
      status: 'pending',
      nextRetryAt: new Date(now.getTime() + 60_000),
    })
  })
  deps.logger.warn({ tenantId: args.tenantId, error }, 'mensaje encolado para reintento')
}

/** Álbum: una imagen/video por URL (pie solo en el primero); un fallo no detiene el resto. */
export async function sendAlbum(
  deps: OutboundDeps,
  channel: ResolvedChannel,
  to: string,
  items: OutboundMedia[],
  /**
   * cada foto/video enviado (la Bandeja lo muestra agrupado como álbum). se espera a
   * que lo registre antes del siguiente, para que su eco (`fromMe`) ya lo encuentre por su id.
   */
  onSent?: (item: OutboundMedia, messageId: string | null) => void | Promise<void>,
): Promise<number> {
  let sent = 0
  for (const [i, item] of items.entries()) {
    // ráfaga corta (WhatsApp agrupa en álbum las fotos seguidas); el pie, si lo hay, solo
    // viene en el primer archivo.
    if (i > 0) await deps.integrations.sleep(300)
    try {
      const res = await channel.provider.sendMedia(to, {
        ...item,
        url: deps.integrations.absoluteUrl(item.url),
      })
      sent++
      await onSent?.(item, res.messageId)
    } catch (err) {
      try {
        await deps.integrations.sleep(1000)
        const res = await channel.provider.sendMedia(to, {
          ...item,
          url: deps.integrations.absoluteUrl(item.url),
        })
        sent++
        await onSent?.(item, res.messageId)
      } catch {
        deps.logger.warn({ err: errorMessage(err) }, 'no se pudo enviar una imagen del álbum')
      }
    }
  }
  return sent
}

/**
 * Actualiza el estado de entrega de un mensaje saliente y la vía por la que salió
 * (`messages.channel_id`: la bandeja muestra "vía QR / vía API" si el número tiene dos).
 */
export async function markDelivery(
  deps: Pick<AppDeps, 'data'>,
  messageRowId: string,
  status: 'sent' | 'failed' | 'pending',
  providerMessageId?: string | null,
  channelId?: string | null,
) {
  await deps.data.withSystem(async (tx) => {
    const [row] = await tx
      .update(messages)
      .set({
        deliveryStatus: status,
        // «Info del mensaje» (la primera confirmación del canal).
        ...(status === 'sent' ? { sentAt: sql`coalesce(${messages.sentAt}, now())` } : {}),
        ...(providerMessageId ? { whatsappMessageId: providerMessageId } : {}),
        ...(channelId ? { channelId } : {}),
      })
      .where(and(eq(messages.id, messageRowId)))
      .returning({ tenantId: messages.tenantId, conversationId: messages.conversationId })
    // la Bandeja actualiza el ✓ (enviado) o el aviso de error sin recargar.
    if (row) {
      await publishEvent(tx, row.tenantId, 'message.updated', {
        id: messageRowId,
        conversationId: row.conversationId,
        change: 'status',
      })
    }
  })
}
