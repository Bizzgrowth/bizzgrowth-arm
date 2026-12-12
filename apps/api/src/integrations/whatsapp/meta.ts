import { createHmac, timingSafeEqual } from 'node:crypto'
import { metaInteractive } from '@inmobiliaria/contracts'
import { download, type HttpFetch, readBody, request } from '../http'
import { isBsuid, senderKey } from './identity'
import { setMetaBlocked } from './meta-contacts'
import { metaSenderIdentity } from './meta-identity'
import { metaMessageAsUpdate, metaMessageExtras, metaStatusUpdates } from './meta-messages'
import { digits, toE164 } from './phone'
import {
  type ConnectState,
  type InboundType,
  type MediaRef,
  type OutboundMedia,
  type ParsedWebhook,
  ProviderError,
  type SendOptions,
  type SendResult,
  type TemplateMessage,
  type WhatsAppProvider,
} from './types'

/*
 * WhatsApp Business Cloud API (Meta Graph). Credenciales por canal: phone_number_id, WABA id y
 * access token (cifrados en BD). Versión del Graph: META_GRAPH_VERSION (por defecto v21.0).
 *  - Texto libre solo dentro de la ventana de 24 h desde el último mensaje del cliente; fuera de
 *    ella Meta exige plantilla aprobada (las 8 heredadas, ver templates.ts).
 *  - Multimedia por enlace público (`link`).
 *  - Webhook: GET de verificación (`hub.verify_token` por canal) y POST firmado con
 *    `X-Hub-Signature-256` (HMAC-SHA256 del cuerpo crudo con el secreto de la app).
 *  - Grupos: no soportados por la Cloud API.
 */

export interface MetaConfig {
  phoneNumberId: string
  wabaId?: string
  accessToken: string
  graphVersion: string
  templateLanguage: string
  /** Base del Graph (pruebas). */
  graphUrl?: string
  /**
   * lee un archivo propio (adjunto del CRM) para SUBIRLO a Meta (`POST /{pnid}/media`) y
   * enviarlo por id: los adjuntos son privados y Meta no podría descargarlos por enlace.
   */
  loadMedia?: (url: string) => Promise<{ data: Uint8Array; mimeType: string } | null>
}

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')

export function createMetaProvider(cfg: MetaConfig, fetchFn: HttpFetch): WhatsAppProvider {
  const graph = `${(cfg.graphUrl ?? 'https://graph.facebook.com').replace(/\/+$/, '')}/${cfg.graphVersion}`
  const auth = { Authorization: `Bearer ${cfg.accessToken}` }

  async function call<T = Json>(method: string, path: string, json?: unknown): Promise<T> {
    let res: Response
    try {
      res = await request(fetchFn, 'Meta Graph', `${graph}${path}`, {
        method,
        headers: auth,
        json,
        timeoutMs: 20_000,
      })
    } catch (err) {
      throw new ProviderError('upstream', err instanceof Error ? err.message : String(err), 0)
    }
    const body = await readBody(res)
    if (!res.ok) {
      const e = asObj(asObj(body).error)
      const msg = asStr(e.message) || (typeof body === 'string' ? body : JSON.stringify(body))
      const code = res.status === 401 || e.code === 190 ? 'invalid_credentials' : 'upstream'
      // el código de Meta (`#131026`…) va en el mensaje para que el llamador lo distinga.
      const tag = typeof e.code === 'number' ? ` (#${e.code})` : ''
      throw new ProviderError(code, `Meta ${res.status}${tag}: ${msg.slice(0, 300)}`, res.status)
    }
    return body as T
  }

  const send = async (to: string, payload: Json, opts?: SendOptions): Promise<SendResult> => {
    const body = await call<Json>('POST', `/${cfg.phoneNumberId}/messages`, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      // cliente sin teléfono visible (nombre de usuario) → se le escribe por su BSUID.
      ...(isBsuid(to) ? { recipient: to.trim() } : { to: digits(to) }),
      // respuesta citada (`context.message_id`).
      ...(opts?.replyTo ? { context: { message_id: opts.replyTo.id } } : {}),
      ...payload,
    })
    const first = Array.isArray(body.messages) ? asObj(body.messages[0]) : {}
    return { messageId: asStr(first.id) || null }
  }

  /** `POST /{pnid}/media` (multipart): id del archivo subido, o null si no es propio. */
  const uploadOwn = async (media: OutboundMedia): Promise<string | null> => {
    // Solo los adjuntos de la Bandeja (privados); las fotos públicas siguen por enlace.
    if (!cfg.loadMedia || !/\/whatsapp\//.test(media.url)) return null
    const file = await cfg.loadMedia(media.url)
    if (!file) return null
    const form = new FormData()
    form.append('messaging_product', 'whatsapp')
    form.append('type', file.mimeType)
    form.append(
      'file',
      new Blob([Buffer.from(file.data)], { type: file.mimeType }),
      media.filename ?? 'archivo',
    )
    let res: Response
    try {
      res = await fetchFn(`${graph}/${cfg.phoneNumberId}/media`, {
        method: 'POST',
        headers: auth,
        body: form,
        signal: AbortSignal.timeout(60_000),
      })
    } catch (err) {
      throw new ProviderError('upstream', err instanceof Error ? err.message : String(err), 0)
    }
    const body = asObj(await readBody(res))
    if (!res.ok) {
      const msg = asStr(asObj(body.error).message) || `HTTP ${res.status}`
      throw new ProviderError('upstream', `Meta ${res.status}: ${msg.slice(0, 300)}`, res.status)
    }
    return asStr(body.id) || null
  }

  const info = async (): Promise<ConnectState> => {
    const body = await call<Json>(
      'GET',
      `/${cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`,
    )
    const display = asStr(body.display_phone_number)
    return {
      status: 'connected',
      qrCode: null,
      pairingCode: null,
      phoneNumber: display ? toE164(display) : null,
      externalId: cfg.phoneNumberId,
    }
  }

  return {
    kind: 'meta',
    capabilities: { groups: false, templates: true, presence: true, qr: false },

    sendText: (to, text, opts) =>
      send(
        to,
        { type: 'text', text: { body: text, preview_url: opts?.linkPreview !== false } },
        opts,
      ),

    // botones de respuesta (≤ 3) o lista (4–10) con los límites oficiales ya aplicados.
    sendOptions: (to, msg, opts) =>
      send(to, { type: 'interactive', interactive: metaInteractive(msg) }, opts),

    async sendMedia(to, media: OutboundMedia, opts) {
      // lo propio se sube y se envía por id; lo externo (fotos públicas) por enlace.
      const mediaId = await uploadOwn(media)
      return send(
        to,
        {
          type: media.type,
          [media.type]: {
            ...(mediaId ? { id: mediaId } : { link: media.url }),
            ...(media.caption && media.type !== 'audio' ? { caption: media.caption } : {}),
            ...(media.type === 'document' && media.filename ? { filename: media.filename } : {}),
            // Nota de voz: OGG/Opus con `voice: true` (messages/audio-messages).
            ...(media.type === 'audio' && media.voice ? { voice: true } : {}),
          },
        },
        opts,
      )
    },

    async react(to, target, emoji) {
      await send(to, { type: 'reaction', reaction: { message_id: target.id, emoji: emoji ?? '' } })
    },

    async markRead(_to, target) {
      await call('POST', `/${cfg.phoneNumberId}/messages`, {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: target.id,
      })
    },

    sendTemplate: (to, t: TemplateMessage) =>
      send(to, {
        type: 'template',
        template: {
          name: t.name,
          language: { code: cfg.templateLanguage },
          components: [
            {
              type: 'body',
              parameters: t.params.map((text) => ({ type: 'text', text: text || '-' })),
            },
            ...(t.buttons ?? []).map((b, index) => ({
              type: 'button',
              sub_type: 'quick_reply',
              index: String(index),
              parameters: [{ type: 'payload', payload: b.payload }],
            })),
          ],
        },
      }),

    async sendPresence(_to, opts) {
      // Meta solo admite el indicador asociado a un mensaje recibido (lo marca como leído). Se
      // apaga solo al responder o a los 25 s («Typing indicators», Cloud API): no hay `paused`.
      if (!opts?.messageId || opts.state === 'paused') return
      try {
        await call('POST', `/${cfg.phoneNumberId}/messages`, {
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: opts.messageId,
          typing_indicator: { type: 'text' },
        })
      } catch {
        // cosmético
      }
    },

    async sendToGroup() {
      throw new ProviderError(
        'unsupported',
        'La API de WhatsApp de Meta no permite enviar a grupos',
      )
    },

    async downloadMedia(ref: MediaRef) {
      const meta = await call<Json>('GET', `/${encodeURIComponent(ref.id)}`)
      const url = asStr(meta.url)
      if (!url) throw new ProviderError('upstream', 'Meta no devolvió la URL de la multimedia')
      try {
        const file = await download(fetchFn, 'Meta Graph', url, { headers: auth })
        return { data: file.data, mimeType: asStr(meta.mime_type) || file.mimeType }
      } catch (err) {
        throw new ProviderError('upstream', err instanceof Error ? err.message : String(err))
      }
    },

    async connect() {
      const state = await info()
      // Suscribe la app a la WABA para recibir webhooks (idempotente; no bloquea si falla).
      if (cfg.wabaId) {
        try {
          await call('POST', `/${cfg.wabaId}/subscribed_apps`)
        } catch {
          // Puede requerir permisos adicionales; el webhook también se configura en el panel.
        }
      }
      return state
    },

    status: info,
    async disconnect() {},
    async remove() {},

    /** bloqueo oficial (`POST|DELETE /{phone_number_id}/block_users`, meta-contacts.ts). */
    setBlocked: (to: string, blocked: boolean) =>
      setMetaBlocked(call, cfg.phoneNumberId, digits(to), blocked),
  }
}

// ---------------------------------------------------------------------------
// Webhook entrante
// ---------------------------------------------------------------------------

/** Verifica `X-Hub-Signature-256: sha256=<hex>` (HMAC-SHA256 del cuerpo crudo). */
export function verifyMetaSignature(
  rawBody: string | Uint8Array,
  header: string | undefined | null,
  appSecret: string,
): boolean {
  if (!header || !appSecret || !header.startsWith('sha256=')) return false
  const expected = createHmac('sha256', appSecret).update(rawBody).digest()
  let given: Buffer
  try {
    given = Buffer.from(header.slice(7), 'hex')
  } catch {
    return false
  }
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export function signMetaBody(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`
}

const MEDIA_TYPES: Record<string, InboundType> = {
  image: 'image',
  audio: 'audio',
  video: 'video',
  document: 'document',
  sticker: 'sticker',
}

export interface MetaWebhookFilter {
  /**
   * SEC-13: número (`phone_number_id`) del canal que recibe el webhook. Con filtro, cada CAMBIO
   * se evalúa por separado: solo se aceptan los que traen `metadata.phone_number_id` igual a
   * este; los de otro número o sin `metadata` se descartan (y se cuentan en `rejectedChanges`).
   * `null` = el canal no tiene número conocido → se descarta todo.
   */
  phoneNumberId: string | null
}

export function parseMetaWebhook(
  body: unknown,
  filter?: MetaWebhookFilter,
): ParsedWebhook & { phoneNumberIds: string[]; rejectedChanges: number } {
  const out: ParsedWebhook & { phoneNumberIds: string[]; rejectedChanges: number } = {
    messages: [],
    events: [],
    updates: [],
    phoneNumberIds: [],
    rejectedChanges: 0,
  }
  const entries = Array.isArray(asObj(body).entry) ? (asObj(body).entry as unknown[]) : []
  for (const entry of entries) {
    const changes = asObj(entry).changes
    for (const change of Array.isArray(changes) ? changes : []) {
      const value = asObj(asObj(change).value)
      const pnid = asStr(asObj(value.metadata).phone_number_id)
      if (pnid) out.phoneNumberIds.push(pnid)
      if (filter && (!filter.phoneNumberId || pnid !== filter.phoneNumberId)) {
        out.rejectedChanges++
        continue
      }
      const contacts = Array.isArray(value.contacts) ? value.contacts.map(asObj) : []
      // estados de entrega/lectura (meta-messages.ts).
      out.updates?.push(...metaStatusUpdates(value))
      const messages = Array.isArray(value.messages) ? value.messages.map(asObj) : []
      for (const m of messages) {
        // ediciones, reacciones y borrados llegan como actualización, no como mensaje nuevo.
        const update = metaMessageAsUpdate(m)
        if (update) {
          out.updates?.push(update)
          continue
        }
        // con nombre de usuario Meta puede omitir el teléfono; el BSUID viene siempre.
        const sender = metaSenderIdentity(m, contacts)
        const from = senderKey(sender.identity)
        if (!from) continue
        const mtype = asStr(m.type)
        let type: InboundType = 'unknown'
        let text = ''
        let mediaRef: MediaRef | null = null
        let buttonPayload: string | null = null
        let location: { latitude: number; longitude: number } | null = null
        if (mtype === 'text') {
          type = 'text'
          text = asStr(asObj(m.text).body).trim()
        } else if (mtype === 'button') {
          type = 'button'
          text = asStr(asObj(m.button).text).trim()
          buttonPayload = asStr(asObj(m.button).payload) || null
        } else if (mtype === 'interactive') {
          const i = asObj(m.interactive)
          const reply = asObj(i.button_reply ?? i.list_reply)
          type = 'button'
          text = asStr(reply.title).trim()
          buttonPayload = asStr(reply.id) || null
        } else if (mtype === 'location') {
          const l = asObj(m.location)
          type = 'location'
          location = { latitude: Number(l.latitude), longitude: Number(l.longitude) }
        } else if (MEDIA_TYPES[mtype]) {
          const media = asObj(m[mtype])
          type = MEDIA_TYPES[mtype] ?? 'unknown'
          text = asStr(media.caption).trim()
          mediaRef = {
            id: asStr(media.id),
            mimeType: asStr(media.mime_type) || undefined,
            filename: asStr(media.filename) || undefined,
            caption: asStr(media.caption) || undefined,
            voice: media.voice === true ? true : undefined,
          }
        }
        const ts = Number(m.timestamp)
        out.messages.push({
          provider: 'meta',
          from,
          // Sin teléfono se responde al BSUID (`recipient`, ver `send`).
          replyTo: sender.identity.phone ? digits(sender.identity.phone) : from,
          messageId: asStr(m.id),
          type,
          text,
          mediaRef,
          fromMe: false,
          isGroup: false,
          buttonPayload,
          senderName: sender.name,
          senderHandle: sender.username,
          waIdentity: sender.identity,
          timestamp: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date(),
          quotedText: null,
          location,
          ...metaMessageExtras(m),
        })
      }
    }
  }
  return out
}
