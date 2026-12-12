import { createHmac, timingSafeEqual } from 'node:crypto'
import { download, type HttpFetch, readBody, request } from '../http'
import { toE164 } from './phone'
import {
  type ConnectState,
  type InboundType,
  type MediaRef,
  type OutboundMedia,
  type ParsedWebhook,
  ProviderError,
  type SendResult,
  type TemplateMessage,
  type TemplateName,
  type WhatsAppProvider,
} from './types'

/*
 * Twilio WhatsApp (API REST 2010-04-01). Credenciales: Account SID + Auth Token (del canal o
 * TWILIO_* del servidor), número remitente `whatsapp:+…` o Messaging Service SID.
 *  - Plantillas: Content API (`ContentSid` + `ContentVariables`) con el SID configurado por
 *    plantilla en el canal; si falta, se envía el texto equivalente (válido en la ventana 24 h).
 *  - Webhook firmado con `X-Twilio-Signature` = base64(HMAC-SHA1(authToken, URL + parámetros
 *    POST ordenados concatenados clave+valor)).
 *  - Multimedia entrante: `MediaUrl0` con autenticación básica.
 *  - Grupos e indicador "escribiendo…": no soportados (no-op / error).
 */

export interface TwilioConfig {
  accountSid: string
  authToken: string
  fromNumber: string
  messagingServiceSid?: string
  /** Content SID (`HX…`) por plantilla aprobada. */
  contentSids?: Partial<Record<TemplateName, string>>
  apiUrl?: string
}

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')

const wa = (n: string) =>
  n.startsWith('whatsapp:') ? n : `whatsapp:${n.startsWith('+') ? n : `+${n}`}`

/** SEC-25: ¿URL de multimedia de Twilio? (https, host `twilio.com` o subdominio, sin puerto). */
export function isTwilioMediaUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase()
    return (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      (host === 'api.twilio.com' || host.endsWith('.twilio.com'))
    )
  } catch {
    return false
  }
}

export function createTwilioProvider(cfg: TwilioConfig, fetchFn: HttpFetch): WhatsAppProvider {
  const api = (cfg.apiUrl ?? 'https://api.twilio.com').replace(/\/+$/, '')
  const basic = `Basic ${Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString('base64')}`
  const account = `${api}/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}`

  async function call<T = Json>(method: string, url: string, form?: URLSearchParams): Promise<T> {
    let res: Response
    try {
      res = await request(fetchFn, 'Twilio', url, {
        method,
        headers: {
          Authorization: basic,
          ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        },
        body: form?.toString(),
        timeoutMs: 20_000,
      })
    } catch (err) {
      throw new ProviderError('upstream', err instanceof Error ? err.message : String(err), 0)
    }
    const body = await readBody(res)
    if (!res.ok) {
      const msg =
        asStr(asObj(body).message) || (typeof body === 'string' ? body : JSON.stringify(body))
      const code = res.status === 401 ? 'invalid_credentials' : 'upstream'
      throw new ProviderError(code, `Twilio ${res.status}: ${msg.slice(0, 300)}`, res.status)
    }
    return body as T
  }

  const send = async (to: string, fields: Record<string, string>): Promise<SendResult> => {
    const form = new URLSearchParams({ To: wa(to), ...fields })
    if (cfg.messagingServiceSid) form.set('MessagingServiceSid', cfg.messagingServiceSid)
    else form.set('From', wa(cfg.fromNumber))
    const body = await call<Json>('POST', `${account}/Messages.json`, form)
    return { messageId: asStr(body.sid) || null }
  }

  const info = async (): Promise<ConnectState> => {
    const body = await call<Json>('GET', `${account}.json`)
    const status = asStr(body.status)
    if (status && status !== 'active') {
      throw new ProviderError('invalid_credentials', `Cuenta de Twilio en estado ${status}`)
    }
    return {
      status: 'connected',
      qrCode: null,
      pairingCode: null,
      phoneNumber: toE164(cfg.fromNumber),
      externalId: cfg.messagingServiceSid ?? toE164(cfg.fromNumber) ?? cfg.fromNumber,
    }
  }

  return {
    kind: 'twilio',
    capabilities: { groups: false, templates: true, presence: false, qr: false },

    sendText: (to, text) => send(to, { Body: text }),

    sendMedia: (to, media: OutboundMedia) =>
      send(to, { MediaUrl: media.url, ...(media.caption ? { Body: media.caption } : {}) }),

    sendTemplate(to, t: TemplateMessage) {
      const sid =
        t.name === 'retomar_conversacion' || t.name === 'seguimiento_cliente'
          ? undefined
          : cfg.contentSids?.[t.name]
      if (!sid) return send(to, { Body: t.fallbackText })
      const vars: Record<string, string> = {}
      t.params.forEach((p, i) => {
        vars[String(i + 1)] = p
      })
      return send(to, { ContentSid: sid, ContentVariables: JSON.stringify(vars) })
    },

    async sendPresence() {},

    async sendToGroup() {
      throw new ProviderError(
        'unsupported',
        'Twilio no permite enviar mensajes a grupos de WhatsApp',
      )
    },

    async downloadMedia(ref: MediaRef) {
      // SEC-25: las credenciales de la cuenta solo viajan a Twilio (https y *.twilio.com). La
      // URL sale del webhook; si apunta a otro host no se descarga. Twilio redirige a su CDN y
      // `fetch` quita `Authorization` en una redirección a otro origen.
      if (!isTwilioMediaUrl(ref.id)) {
        throw new ProviderError('upstream', 'Twilio: URL de multimedia no válida')
      }
      try {
        return await download(fetchFn, 'Twilio', ref.id, { headers: { Authorization: basic } })
      } catch (err) {
        throw new ProviderError('upstream', err instanceof Error ? err.message : String(err))
      }
    },

    connect: info,
    status: info,
    async disconnect() {},
    async remove() {},
  }
}

// ---------------------------------------------------------------------------
// Webhook entrante
// ---------------------------------------------------------------------------

/** Firma esperada de Twilio para una URL y parámetros POST. */
export function twilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + (params[k] ?? ''), url)
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64')
}

export function verifyTwilioSignature(
  authToken: string,
  signature: string | undefined | null,
  url: string,
  params: Record<string, string>,
): boolean {
  if (!signature || !authToken) return false
  const expected = Buffer.from(twilioSignature(authToken, url, params))
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function typeFromMime(mime: string): InboundType {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  return 'document'
}

/** Normaliza el formulario `application/x-www-form-urlencoded` del webhook de Twilio. */
export function parseTwilioWebhook(params: Record<string, string>): ParsedWebhook {
  const out: ParsedWebhook = { messages: [], events: [] }
  const sid = params.MessageSid ?? params.SmsMessageSid
  if (!sid || !params.From) return out
  const fromRaw = params.From
  const from = toE164(fromRaw) ?? fromRaw.replace(/^whatsapp:/, '')
  const numMedia = Number(params.NumMedia ?? '0')
  let type: InboundType = params.Body ? 'text' : 'unknown'
  let mediaRef: MediaRef | null = null
  let buttonPayload: string | null = null
  let location: { latitude: number; longitude: number } | null = null
  let text = (params.Body ?? '').trim()
  if (params.ButtonPayload || params.ButtonText) {
    type = 'button'
    buttonPayload = params.ButtonPayload || null
    text = (params.ButtonText ?? text).trim()
  } else if (numMedia > 0 && params.MediaUrl0) {
    const mime = params.MediaContentType0 ?? 'application/octet-stream'
    type = typeFromMime(mime)
    mediaRef = { id: params.MediaUrl0, mimeType: mime, caption: text || undefined }
  } else if (params.Latitude && params.Longitude) {
    type = 'location'
    location = { latitude: Number(params.Latitude), longitude: Number(params.Longitude) }
  }
  out.messages.push({
    provider: 'twilio',
    from,
    replyTo: from,
    messageId: sid,
    type,
    text,
    mediaRef,
    fromMe: false,
    isGroup: false,
    buttonPayload,
    senderName: params.ProfileName || null,
    timestamp: new Date(),
    quotedText: null,
    location,
  })
  return out
}
