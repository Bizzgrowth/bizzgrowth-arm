import { download, type HttpFetch, readBody, request } from '../http'
import {
  type ConnectState,
  type ContactProfileInfo,
  type MediaRef,
  type MessagingProvider,
  type OutboundMedia,
  ProviderError,
  type SenderProfile,
  type SendOptions,
  type SendResult,
  type TemplateMessage,
} from '../whatsapp/types'

/*
 * Instagram Direct y Facebook Messenger (plataforma de mensajería de Meta). Mismo Send API:
 *   POST /{cuenta}/messages  { recipient: { id }, messaging_type, message | sender_action }
 *  - Instagram con inicio de sesión de Instagram: host graph.instagram.com, `{cuenta}` = id de
 *    la cuenta profesional (`user_id` de GET /me), token de la cuenta.
 *  - Instagram con página de Facebook y Messenger: host graph.facebook.com, `{cuenta}` = id de
 *    la página, token de la página.
 * Ventana: texto/adjuntos libres solo dentro de las 24 h desde el último mensaje del cliente
 * (`messaging_type: RESPONSE`); respuestas HUMANAS hasta 7 días con `MESSAGE_TAG` +
 * `HUMAN_AGENT`. Fuera de ventana Meta responde código 10 (subcódigos 2018278 / 2534022) →
 * `ProviderError('outside_window')` (definitivo, no se reintenta).
 * No hay plantillas aprobadas como en WhatsApp: `sendTemplate` envía el texto equivalente (solo
 * vale dentro de la ventana). Sin grupos. "Escribiendo…" = `sender_action: typing_on`.
 * Adjuntos entrantes: URL de la CDN de Meta (temporal) que se descarga sin token.
 */

export type MetaMessagingPlatform = 'instagram' | 'messenger'

export interface MetaMessagingConfig {
  platform: MetaMessagingPlatform
  /** `instagram` = graph.instagram.com (Instagram Login); `facebook` = graph.facebook.com. */
  host: 'instagram' | 'facebook'
  /** Id usado en las rutas del Send API (cuenta de Instagram o página). */
  accountId: string
  /** Id de la cuenta de Instagram (Instagram vía página: el de la cuenta vinculada). */
  igUserId?: string
  accessToken: string
  graphVersion: string
  /** Base del Graph (pruebas). */
  graphUrl?: string
}

/** Límite de texto por mensaje: Instagram 1000 bytes UTF-8, Messenger 2000 caracteres. */
export const TEXT_LIMIT: Record<MetaMessagingPlatform, { max: number; unit: 'bytes' | 'chars' }> = {
  instagram: { max: 1000, unit: 'bytes' },
  messenger: { max: 2000, unit: 'chars' },
}

/**
 * Campos de webhook a los que se suscribe la cuenta/página (nombres de la referencia de campos
 * de Meta; si Meta rechaza alguno se reintenta solo con `messages`, que incluye los echo en
 * Instagram vía página).
 */
export const SUBSCRIBED_FIELDS: Record<MetaMessagingPlatform, string[]> = {
  instagram: [
    'messages',
    'messaging_postbacks',
    'message_reactions',
    'messaging_seen',
    'message_echoes',
  ],
  messenger: ['messages', 'messaging_postbacks', 'message_reactions', 'message_echoes'],
}

/**
 * `app_id` de los echo enviados desde la bandeja de la página (Meta Business Suite / app de
 * Facebook): una persona del equipo, nunca el asistente (Messenger, desde Graph v12).
 */
export const META_PAGE_INBOX_APP_ID = '26390203743090'

/** Subcódigos de "fuera de la ventana permitida" (código 10: Messenger 2018278, Instagram 2534022). */
const OUTSIDE_WINDOW_SUBCODES = new Set([2018278, 2534022])
/** Destinatario no disponible (551 / 1545041) o la cuenta desactivó el acceso a mensajes (2534041). */
const INVALID_RECIPIENT_SUBCODES = new Set([1545041, 2018001])
/** Adjunto rechazado: muy grande (2018109) o no se pudo descargar la URL (2018008). */
const BAD_ATTACHMENT_SUBCODES = new Set([2018109, 2018008])

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''

/**
 * Quita el formato propio de WhatsApp (`*negrita*`, `_cursiva_`, `~tachado~`, ``` ```código``` ```):
 * Instagram y Messenger muestran los símbolos tal cual.
 */
export function plainText(text: string): string {
  return text
    .replace(/```([\s\S]*?)```/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/(^|[\s(])~([^~\n]+)~(?=[\s).,;:!?]|$)/g, '$1$2')
}

const byteLength = (s: string) => Buffer.byteLength(s, 'utf8')

/**
 * Parte un texto en trozos que caben en el límite del canal, cortando por párrafo, línea,
 * oración o palabra (nunca a mitad de un carácter).
 */
export function splitText(text: string, limit: { max: number; unit: 'bytes' | 'chars' }): string[] {
  const size = (s: string) => (limit.unit === 'bytes' ? byteLength(s) : [...s].length)
  const out: string[] = []
  let rest = text.trim()
  while (rest && size(rest) > limit.max) {
    // Prefijo máximo que cabe (por puntos de código).
    const chars = [...rest]
    let lo = 0
    let acc = 0
    for (const ch of chars) {
      const n = limit.unit === 'bytes' ? byteLength(ch) : 1
      if (acc + n > limit.max) break
      acc += n
      lo++
    }
    const head = chars.slice(0, lo).join('')
    const cut = Math.max(
      head.lastIndexOf('\n\n'),
      head.lastIndexOf('\n'),
      head.lastIndexOf('. '),
      head.lastIndexOf(' '),
    )
    const piece = cut > head.length * 0.4 ? head.slice(0, cut + 1) : head
    out.push(piece.trim())
    rest = rest.slice(piece.length).trim()
  }
  if (rest) out.push(rest)
  return out
}

export function createMetaMessagingProvider(
  cfg: MetaMessagingConfig,
  fetchFn: HttpFetch,
): MessagingProvider {
  const defaultBase =
    cfg.host === 'instagram' ? 'https://graph.instagram.com' : 'https://graph.facebook.com'
  const graph = `${(cfg.graphUrl ?? defaultBase).replace(/\/+$/, '')}/${cfg.graphVersion}`
  const auth = { Authorization: `Bearer ${cfg.accessToken}` }
  const label = cfg.platform === 'instagram' ? 'Instagram' : 'Messenger'
  const limit = TEXT_LIMIT[cfg.platform]

  async function call<T = Json>(method: string, path: string, json?: unknown): Promise<T> {
    let res: Response
    try {
      res = await request(fetchFn, `${label} Graph`, `${graph}${path}`, {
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
      const code = Number(e.code)
      const sub = Number(e.error_subcode)
      const msg = asStr(e.message) || (typeof body === 'string' ? body : JSON.stringify(body))
      const text = `${label} ${res.status}: ${msg.slice(0, 300)}`
      if (OUTSIDE_WINDOW_SUBCODES.has(sub) || (code === 10 && /allowed window/i.test(msg))) {
        throw new ProviderError('outside_window', text, res.status)
      }
      if (res.status === 401 || code === 190 || sub === 2534041 || sub === 2018028) {
        throw new ProviderError('invalid_credentials', text, res.status)
      }
      if (code === 551 || INVALID_RECIPIENT_SUBCODES.has(sub)) {
        throw new ProviderError('invalid_recipient', text, res.status)
      }
      if (BAD_ATTACHMENT_SUBCODES.has(sub)) {
        throw new ProviderError('unsupported', text, res.status)
      }
      throw new ProviderError('upstream', text, res.status)
    }
    return body as T
  }

  const tagFields = (opts?: SendOptions): Json =>
    opts?.humanAgent
      ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
      : { messaging_type: 'RESPONSE' }

  const sendMessage = async (
    to: string,
    message: Json,
    opts?: SendOptions,
  ): Promise<SendResult> => {
    const body = await call<Json>('POST', `/${cfg.accountId}/messages`, {
      recipient: { id: to },
      ...tagFields(opts),
      // respuesta citada (`reply_to.mid`, Instagram y Messenger).
      ...(opts?.replyTo ? { reply_to: { mid: opts.replyTo.id } } : {}),
      message,
    })
    return { messageId: asStr(body.message_id) || null }
  }

  const sendText = async (to: string, text: string, opts?: SendOptions): Promise<SendResult> => {
    const parts = splitText(plainText(text), limit)
    let last: SendResult = { messageId: null }
    for (const part of parts) last = await sendMessage(to, { text: part }, opts)
    return last
  }

  const info = async (): Promise<ConnectState> => {
    if (cfg.platform === 'instagram' && cfg.host === 'instagram') {
      const raw = await call<Json>('GET', '/me?fields=user_id,username,name')
      // La doc de Meta muestra la respuesta a veces envuelta en `data: [...]`.
      const me = Array.isArray(raw.data) ? asObj(raw.data[0]) : raw
      const userId = asStr(me.user_id) || asStr(me.id)
      const username = asStr(me.username)
      return {
        status: 'connected',
        qrCode: null,
        pairingCode: null,
        phoneNumber: null,
        externalId: userId || cfg.accountId,
        accountHandle: username ? `@${username}` : asStr(me.name) || null,
      }
    }
    if (cfg.platform === 'instagram') {
      // Instagram vinculado a una página: la cuenta de Instagram de la página.
      const page = await call<Json>(
        'GET',
        `/${cfg.accountId}?fields=name,instagram_business_account{id,username}`,
      )
      const ig = asObj(page.instagram_business_account)
      const igId = asStr(ig.id) || cfg.igUserId || ''
      if (!igId) {
        throw new ProviderError(
          'invalid_credentials',
          'La página no tiene una cuenta profesional de Instagram vinculada',
        )
      }
      const username = asStr(ig.username)
      return {
        status: 'connected',
        qrCode: null,
        pairingCode: null,
        phoneNumber: null,
        externalId: igId,
        accountHandle: username ? `@${username}` : null,
      }
    }
    const page = await call<Json>('GET', `/${cfg.accountId}?fields=id,name`)
    return {
      status: 'connected',
      qrCode: null,
      pairingCode: null,
      phoneNumber: null,
      externalId: asStr(page.id) || cfg.accountId,
      accountHandle: asStr(page.name) || null,
    }
  }

  const subscriptionPath = (accountId = cfg.accountId) => `/${accountId}/subscribed_apps`

  return {
    kind: cfg.platform,
    capabilities: {
      groups: false,
      templates: false,
      presence: true,
      qr: false,
      messagingWindow: true,
      // Instagram documenta imágenes PNG/JPEG (≤ 8 MB); Messenger no lo restringe en la doc.
      ...(cfg.platform === 'instagram' ? { imageFormats: ['jpg', 'jpeg', 'png'] } : {}),
    },

    sendText,

    sendMedia: async (to, media: OutboundMedia, opts) => {
      // Imagen, video, audio o archivo por URL pública (Meta la descarga). Sin pie de foto:
      // si viene, se manda como texto aparte (el adjunto de Meta no admite caption).
      const type = media.type === 'document' ? 'file' : media.type
      const res = await sendMessage(
        to,
        { attachment: { type, payload: { url: media.url, is_reusable: false } } },
        opts,
      )
      if (media.caption) await sendText(to, media.caption, opts)
      return res
    },

    /** reacción (`sender_action: react|unreact`, payload `{message_id, reaction}`). */
    async react(to, target, emoji) {
      await call('POST', `/${cfg.accountId}/messages`, {
        recipient: { id: to },
        sender_action: emoji ? 'react' : 'unreact',
        payload: emoji ? { message_id: target.id, reaction: emoji } : { message_id: target.id },
      })
    },

    /** «visto» (`mark_seen`, documentado para Messenger; Instagram no lo ofrece). */
    ...(cfg.platform === 'messenger'
      ? {
          async markRead(to: string) {
            await call('POST', `/${cfg.accountId}/messages`, {
              recipient: { id: to },
              sender_action: 'mark_seen',
            })
          },
        }
      : {}),

    // Sin plantillas aprobadas: el texto equivalente (solo dentro de la ventana).
    sendTemplate: (to, t: TemplateMessage) => sendText(to, t.fallbackText),

    async sendPresence(to, opts) {
      try {
        await call('POST', `/${cfg.accountId}/messages`, {
          recipient: { id: to },
          // «Sender actions» de Messenger: `typing_on` / `typing_off`.
          sender_action: opts?.state === 'paused' ? 'typing_off' : 'typing_on',
        })
      } catch {
        // cosmético
      }
    },

    async sendToGroup() {
      throw new ProviderError('unsupported', `${label} no tiene grupos`)
    },

    async downloadMedia(ref: MediaRef) {
      if (!/^https:\/\//i.test(ref.id)) {
        throw new ProviderError('upstream', 'Adjunto sin URL descargable')
      }
      try {
        // La URL de la CDN de Meta es temporal y no exige token.
        return await download(fetchFn, `${label} CDN`, ref.id)
      } catch (err) {
        throw new ProviderError('upstream', err instanceof Error ? err.message : String(err))
      }
    },

    async connect() {
      const state = await info()
      // Suscribe la cuenta/página a la app (idempotente). Si Meta rechaza algún campo, se
      // reintenta con `messages`; si tampoco, el webhook se suscribe desde el panel de Meta.
      for (const fields of [SUBSCRIBED_FIELDS[cfg.platform], ['messages']]) {
        try {
          // Instagram Login: la cuenta real sale de GET /me (puede no venir en la conexión).
          const path = subscriptionPath(
            cfg.host === 'instagram' ? (state.externalId ?? cfg.accountId) : cfg.accountId,
          )
          await call('POST', `${path}?subscribed_fields=${fields.join(',')}`)
          break
        } catch (err) {
          if (err instanceof ProviderError && err.code === 'invalid_credentials') throw err
        }
      }
      return state
    },

    status: info,

    async disconnect() {},

    async remove() {
      try {
        await call('DELETE', subscriptionPath())
      } catch {
        // la suscripción puede no existir; no bloquea el borrado
      }
    },

    async senderProfile(userId: string): Promise<SenderProfile | null> {
      try {
        if (cfg.platform === 'instagram') {
          const p = await call<Json>('GET', `/${encodeURIComponent(userId)}?fields=name,username`)
          const username = asStr(p.username)
          return { name: asStr(p.name) || null, handle: username ? `@${username}` : null }
        }
        const p = await call<Json>(
          'GET',
          `/${encodeURIComponent(userId)}?fields=first_name,last_name`,
        )
        const name = [asStr(p.first_name), asStr(p.last_name)].filter(Boolean).join(' ')
        return { name: name || null, handle: null }
      } catch {
        return null
      }
    },

    /**
     * perfil con foto para guardarla (`modules/inbox/avatar.ts`). Instagram: User Profile
     * API (`name,username,profile_pic`; permisos `instagram_business_basic` +
     * `instagram_business_manage_messages`, o vía página `instagram_basic` +
     * `instagram_manage_messages`). Messenger: `/{psid}?fields=first_name,last_name,profile_pic`
     * (función «Business Asset User Profile Access»). En ambos la persona debe haber escrito.
     * `profile_pic` caduca en días. Sin permiso Meta responde error o un objeto vacío →
     * `ProviderError('unsupported')` (iniciales, sin reintentos); 5xx, 429 o red → `upstream`.
     */
    async contactProfile(userId: string): Promise<ContactProfileInfo | null> {
      const fields =
        cfg.platform === 'instagram'
          ? 'name,username,profile_pic'
          : 'first_name,last_name,profile_pic'
      let p: Json
      try {
        p = await call<Json>('GET', `/${encodeURIComponent(userId)}?fields=${fields}`)
      } catch (err) {
        // Red, 5xx o 429: transitorio (se reintenta con el próximo mensaje).
        if (err instanceof ProviderError && err.code === 'upstream' && err.retryable) throw err
        // Sin el texto de Meta: puede citar el token.
        const status = err instanceof ProviderError ? err.status : 0
        throw new ProviderError('unsupported', `Perfil de ${label} no disponible (${status})`, 0)
      }
      const name =
        cfg.platform === 'instagram'
          ? asStr(p.name) || asStr(p.username)
          : [asStr(p.first_name), asStr(p.last_name)].filter(Boolean).join(' ')
      const picture = asStr(p.profile_pic)
      // Objeto vacío = la app no puede ver el perfil (Messenger lo documenta así).
      if (!name && !picture) {
        throw new ProviderError('unsupported', `${label} no entregó el perfil`, 0)
      }
      return {
        name: name || null,
        about: null,
        pictureUrl: picture || null,
        isBusiness: null,
        description: null,
        email: null,
        website: null,
      }
    },
  }
}
