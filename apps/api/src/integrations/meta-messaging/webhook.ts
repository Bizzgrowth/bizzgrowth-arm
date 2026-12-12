import type { InboundMessage, InboundType, MediaRef } from '../whatsapp/types'
import type { MetaMessagingPlatform } from './provider'

/*
 * Webhook de la plataforma de mensajería de Meta (Instagram `object: "instagram"`, Messenger
 * `object: "page"`): `entry[].messaging[]`. La firma (`X-Hub-Signature-256`) se verifica ANTES
 * con `verifyMetaSignature` (integrations/whatsapp/meta.ts).
 *
 * Qué se hace con cada evento (docs/arquitectura/INTEGRACIONES.md §15.3):
 *  - texto / quick reply / postback → mensaje del cliente (el payload del botón viaja aparte).
 *  - adjuntos image / audio / video / file → multimedia (se descarga de la CDN de Meta).
 *  - sticker / like_heart → `sticker`; share / ig_reel / reel / ig_post → `share` (texto con el enlace).
 *  - respuesta a una historia (`reply_to.story`) → texto con contexto "respondió a tu historia".
 *  - mención en historia (`story_mention`) → se registra, sin respuesta automática.
 *  - reacción (`reaction`) → solo traza, sin respuesta (no es una pregunta).
 *  - `is_echo` → enviado POR la cuenta (asistente o persona desde la app de Meta).
 *  - `is_deleted` / `is_unsupported` / `read` / `delivery` / `messaging_seen` → se ignoran.
 */

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

export type MetaInbound = Omit<InboundMessage, 'tenantId' | 'channelId'>

export interface ParsedMetaMessaging {
  /** `entry[].id`: cuenta de Instagram o página que recibió el evento (enruta el canal). */
  accounts: string[]
  /** Mensajes agrupados por la cuenta que los recibió. */
  byAccount: Map<string, MetaInbound[]>
  messages: MetaInbound[]
  /** Eventos ignorados (lectura, entrega, borrado…), para la traza. */
  ignored: number
}

const MEDIA: Record<string, InboundType> = {
  image: 'image',
  audio: 'audio',
  video: 'video',
  file: 'document',
}

const SHARES = new Set(['share', 'ig_reel', 'reel', 'ig_post', 'template', 'fallback'])

function toDate(ts: unknown): Date {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0) return new Date()
  // Meta envía milisegundos (Messenger) o segundos (algunos eventos de Instagram).
  return new Date(n < 1e12 ? n * 1000 : n)
}

/** Objeto esperado del webhook por plataforma. */
export const WEBHOOK_OBJECT: Record<MetaMessagingPlatform, string> = {
  instagram: 'instagram',
  messenger: 'page',
}

export function parseMetaMessagingWebhook(
  body: unknown,
  platform: MetaMessagingPlatform,
): ParsedMetaMessaging {
  const out: ParsedMetaMessaging = { accounts: [], byAccount: new Map(), messages: [], ignored: 0 }
  const root = asObj(body)
  if (asStr(root.object) !== WEBHOOK_OBJECT[platform]) return out
  for (const entryRaw of asArr(root.entry)) {
    const entry = asObj(entryRaw)
    const account = asStr(entry.id)
    if (account && !out.accounts.includes(account)) out.accounts.push(account)
    const list: MetaInbound[] = out.byAccount.get(account) ?? []
    for (const evRaw of asArr(entry.messaging)) {
      const parsed = parseEvent(asObj(evRaw), platform, account)
      if (parsed) {
        list.push(parsed)
        out.messages.push(parsed)
      } else out.ignored++
    }
    if (list.length) out.byAccount.set(account, list)
  }
  return out
}

function parseEvent(
  ev: Json,
  platform: MetaMessagingPlatform,
  account: string,
): MetaInbound | null {
  const sender = asStr(asObj(ev.sender).id)
  const recipient = asStr(asObj(ev.recipient).id)
  const timestamp = toDate(ev.timestamp)
  const message = asObj(ev.message)
  const isEcho = message.is_echo === true
  // En un echo el remitente es la cuenta y el destinatario el cliente.
  const contact = isEcho ? recipient : sender
  if (!contact || (account && contact === account && !isEcho)) return null

  const base: MetaInbound = {
    provider: platform,
    channelType: platform,
    from: contact,
    replyTo: contact,
    messageId: '',
    type: 'unknown',
    text: '',
    mediaRef: null,
    fromMe: isEcho,
    isGroup: false,
    buttonPayload: null,
    senderName: null,
    timestamp,
    quotedText: null,
    location: null,
    echo: isEcho ? { appId: asStr(message.app_id) || null } : null,
  }

  // Reacción a un mensaje (no genera respuesta).
  if (ev.reaction) {
    const r = asObj(ev.reaction)
    const action = asStr(r.action) === 'unreact' ? 'unreact' : 'react'
    const mid = asStr(r.mid) || null
    return {
      ...base,
      // Un mismo mensaje puede recibir reaccionar/quitar varias veces: id distinto por acción.
      messageId: `reaction:${mid ?? ''}:${action}:${timestamp.getTime()}`,
      type: 'reaction',
      reaction: { action, emoji: asStr(r.emoji) || asStr(r.reaction) || null, mid },
    }
  }

  // Botón (postback): Messenger botones/menú persistente, Instagram icebreakers y botones.
  if (ev.postback) {
    const p = asObj(ev.postback)
    return {
      ...base,
      messageId: asStr(p.mid) || `postback:${timestamp.getTime()}`,
      type: 'button',
      text: asStr(p.title).trim(),
      buttonPayload: asStr(p.payload) || null,
    }
  }

  if (!ev.message) return null
  // el cliente anuló el mensaje (Instagram `is_deleted`): la Bandeja lo marca eliminado.
  if (message.is_deleted === true && asStr(message.mid)) {
    return {
      ...base,
      messageId: `deleted:${asStr(message.mid)}`,
      deleted: true,
      quotedId: asStr(message.mid),
    }
  }
  if (message.is_deleted === true || message.is_unsupported === true) return null

  const mid = asStr(message.mid)
  const text = asStr(message.text).trim()
  const quick = asObj(message.quick_reply)
  const replyTo = asObj(message.reply_to)
  const story = asObj(replyTo.story)
  const attachments = asArr(message.attachments).map(asObj)

  const msg: MetaInbound = { ...base, messageId: mid, text, type: text ? 'text' : 'unknown' }
  // respuesta citada (`reply_to.mid`).
  if (asStr(replyTo.mid)) msg.quotedId = asStr(replyTo.mid)
  if (quick.payload) {
    msg.type = 'button'
    msg.buttonPayload = asStr(quick.payload)
  }
  if (story.id || story.url) {
    msg.storyReply = { id: asStr(story.id) || null, url: asStr(story.url) || null }
  }

  const first = attachments[0]
  if (first) {
    const atype = asStr(first.type)
    const payload = asObj(first.payload)
    const url = asStr(payload.url)
    if (atype === 'story_mention') {
      msg.type = 'story_mention'
    } else if (MEDIA[atype] && url) {
      msg.type = MEDIA[atype] ?? 'unknown'
      const ref: MediaRef = { id: url }
      if (atype === 'audio') ref.voice = true
      if (text) ref.caption = text
      msg.mediaRef = ref
    } else if (atype === 'sticker' || atype === 'like_heart' || payload.sticker_id) {
      msg.type = 'sticker'
    } else if (SHARES.has(atype)) {
      const title = asStr(payload.title)
      msg.type = 'share'
      msg.text = [text, title, url].filter(Boolean).join(' · ')
    } else if (atype === 'location') {
      const c = asObj(payload.coordinates)
      const lat = Number(c.lat)
      const lng = Number(c.long)
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        msg.type = 'location'
        msg.location = { latitude: lat, longitude: lng }
      }
    }
  }
  if (!msg.messageId) return null
  if (msg.type === 'unknown' && !msg.text) return isEcho ? null : msg
  return msg
}
