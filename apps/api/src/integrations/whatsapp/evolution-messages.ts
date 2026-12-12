import { lidFromJid } from './identity'
import { digits, evolutionAddress } from './phone'
import type { InboundMessage, MessageUpdate, ProviderMessageRef } from './types'

/*
 * Evolution API v2.3.x — mensajes ricos y acciones sobre mensajes. Rutas y campos del
 * código fuente oficial (`EvolutionAPI/evolution-api`, `routes/sendMessage.router.ts`,
 * `routes/chat.router.ts`, `dto/sendMessage.dto.ts`, `dto/chat.dto.ts`):
 *   POST   /message/sendReaction/{inst}        { key: {remoteJid, fromMe, id}, reaction }
 *   POST   /message/sendWhatsAppAudio/{inst}   { number, audio (base64), encoding, quoted? }
 *   POST   /chat/updateMessage/{inst}          { number, key, text }
 *   DELETE /chat/deleteMessageForEveryone/{inst} { id, remoteJid, fromMe }
 *   POST   /chat/markMessageAsRead/{inst}      { readMessages: [{remoteJid, fromMe, id}] }
 *   POST   /chat/sendPresence/{inst}           { number, presence: 'paused', delay: 0 } ( *          `presenceSubscribe` sin mostrar nada; `presenceSchema` exige los tres campos)
 *   `quoted: { key: { id, fromMe, remoteJid }, message: { conversation } }` en cualquier envío.
 * Webhook: MESSAGES_UPDATE (estados `SERVER_ACK|DELIVERY_ACK|READ|PLAYED`, `keyId`),
 * MESSAGES_DELETE, MESSAGES_EDITED y, dentro de MESSAGES_UPSERT, `protocolMessage` (REVOKE = 0,
 * MESSAGE_EDIT = 14), `editedMessage` y `reactionMessage`.
 * No se toca `parseMessage` de `evolution.ts`: lo de aquí se aplica antes o después.
 */

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')

export type EvolutionCall = <T = Json>(method: string, path: string, json?: unknown) => Promise<T>

/** JID completo del chat (las claves de mensaje de Baileys lo exigen). */
export function chatJid(to: string): string {
  const addr = evolutionAddress(to)
  return addr.includes('@') ? addr : `${digits(addr)}@s.whatsapp.net`
}

export const messageKey = (to: string, ref: ProviderMessageRef) => ({
  remoteJid: chatJid(to),
  fromMe: ref.fromMe,
  id: ref.id,
  ...(ref.participant ? { participant: ref.participant } : {}),
})

/** `quoted` de los envíos (cita): la clave y el texto citado. */
export const quotedOf = (to: string, ref: ProviderMessageRef | undefined) =>
  ref ? { quoted: { key: messageKey(to, ref), message: { conversation: ref.text ?? '' } } } : {}

/** Acciones sobre mensajes ya enviados (las usa `createEvolutionProvider`). */
export function evolutionMessageActions(call: EvolutionCall, inst: string) {
  return {
    async react(to: string, target: ProviderMessageRef, emoji: string | null) {
      // Reacción vacía = quitarla (mismo comportamiento que WhatsApp).
      await call('POST', `/message/sendReaction/${inst}`, {
        key: messageKey(to, target),
        reaction: emoji ?? '',
      })
    },
    async editMessage(to: string, target: ProviderMessageRef, text: string) {
      await call('POST', `/chat/updateMessage/${inst}`, {
        number: evolutionAddress(to),
        key: messageKey(to, target),
        text,
      })
    },
    async deleteForEveryone(to: string, target: ProviderMessageRef) {
      await call('DELETE', `/chat/deleteMessageForEveryone/${inst}`, {
        id: target.id,
        remoteJid: chatJid(to),
        fromMe: target.fromMe,
      })
    },
    async watchPresence(to: string) {
      // `presenceSubscribe` + `paused`: el cliente no ve nada; su «escribiendo…» llega por webhook.
      await call('POST', `/chat/sendPresence/${inst}`, {
        number: evolutionAddress(to),
        presence: 'paused',
        delay: 0,
      })
    },
    async markRead(to: string, target: ProviderMessageRef) {
      await call('POST', `/chat/markMessageAsRead/${inst}`, {
        readMessages: [messageKey(to, target)],
      })
    },
  }
}

// ---------------------------------------------------------------------------
// Webhook entrante
// ---------------------------------------------------------------------------

const STATUS: Record<string, 'sent' | 'delivered' | 'read'> = {
  SERVER_ACK: 'sent',
  DELIVERY_ACK: 'delivered',
  READ: 'read',
  PLAYED: 'read',
  // Baileys numérico (WebMessageInfo.Status): 2 servidor, 3 entregado, 4 leído, 5 reproducido.
  '2': 'sent',
  '3': 'delivered',
  '4': 'read',
  '5': 'read',
}

/** Texto de un mensaje editado (`editedMessage` / `protocolMessage.editedMessage`). */
function editedText(msg: Json): string {
  // `{ message: {...} }` (Baileys) o el mensaje directo.
  const inner = msg.message ? asObj(msg.message) : msg
  return (
    asStr(inner.conversation) ||
    asStr(asObj(inner.extendedTextMessage).text) ||
    asStr(asObj(inner.imageMessage).caption) ||
    asStr(asObj(inner.videoMessage).caption)
  ).trim()
}

/**
 * Lo que dentro de MESSAGES_UPSERT NO es un mensaje nuevo: reacción, borrado (REVOKE) o edición.
 * Devuelve la actualización o null (entonces se procesa como mensaje con `parseMessage`).
 */
export function upsertAsUpdate(data: Json): MessageUpdate | null {
  const key = asObj(data.key)
  const msg = asObj(data.message)
  const fromMe = key.fromMe === true
  const reaction = asObj(msg.reactionMessage)
  if (Object.keys(reaction).length) {
    const target = asObj(reaction.key)
    const id = asStr(target.id)
    if (!id) return null
    // en un grupo, quién reaccionó (cada participante tiene su reacción).
    const participant = asStr(key.participant)
    const name = asStr(data.pushName)
    return {
      kind: 'reaction',
      id,
      emoji: asStr(reaction.text) || null,
      fromMe,
      ...(participant ? { participant } : {}),
      ...(participant && name ? { participantName: name } : {}),
    }
  }
  const proto = asObj(msg.protocolMessage ?? asObj(msg.editedMessage).message)
  const protoInner = asObj(asObj(asObj(msg.editedMessage).message).protocolMessage)
  const p = Object.keys(protoInner).length ? protoInner : proto
  return Object.keys(p).length ? protocolUpdate(p) : null
}

/**
 * la reacción de una PERSONA (nunca la de la línea) como mensaje `reaction`, a partir de lo
 * que `parseMessage` ya sacó del upsert: quién reaccionó (LID/teléfono de `key.participant` /
 * `participantAlt` en grupos, `remoteJid` / `senderPn` en 1:1), el chat (`replyTo`) y, de
 * `message.reactionMessage`, el id del mensaje reaccionado y el emoji (vacío = quitó la reacción).
 * Evolution 2.3.8: `{ key: { remoteJid, participant?, fromMe, id }, message: { reactionMessage:
 * { key: { id, remoteJid, fromMe, participant? }, text } }, contextInfo? }`.
 */
export function reactionMessage(data: Json, m: Parsed | null): Parsed | null {
  const reaction = asObj(asObj(data.message).reactionMessage)
  const target = asStr(asObj(reaction.key).id)
  if (!m || m.fromMe || !target) return null
  const emoji = asStr(reaction.text).trim()
  return {
    ...m,
    type: 'reaction',
    text: '',
    mediaRef: null,
    quotedText: null,
    reaction: { action: emoji ? 'react' : 'unreact', emoji: emoji || null, mid: target },
  }
}

/**
 * `protocolMessage` de Baileys: REVOKE (0) = borrado para todos; MESSAGE_EDIT (14) = edición.
 * Es el cuerpo de MESSAGES_EDITED en Evolution 2.3.7 (`sendDataWebhook(MESSAGES_EDITED,
 * editedMessage)`, que se envía para ediciones Y para borrados; ese upsert ya no llega como
 * MESSAGES_UPSERT). `fromMe` es el de la clave del mensaje original; quién lo hizo lo decide el
 * CRM con el mensaje guardado (`inbox-messages/updates.ts`).
 */
export function protocolUpdate(p: Json): MessageUpdate | null {
  const target = asStr(asObj(p.key).id)
  const type = String(p.type ?? '')
  if (!target) return null
  const fromMe = asObj(p.key).fromMe === true
  if (type === '0' || type === 'REVOKE') return { kind: 'delete', id: target, fromMe }
  if (type === '14' || type === 'MESSAGE_EDIT' || p.editedMessage) {
    const text = editedText(asObj(p.editedMessage))
    return text ? { kind: 'edit', id: target, text, fromMe } : null
  }
  return null
}

/** Estado de presencia de Baileys → lo que muestra la Bandeja. */
const PRESENCE: Record<string, 'composing' | 'recording' | 'paused'> = {
  composing: 'composing',
  recording: 'recording',
  paused: 'paused',
  available: 'paused',
  unavailable: 'paused',
}

/**
 * PRESENCE_UPDATE (Baileys `presence.update`: `{ id: <jid del chat>, presences: { <jid>: {
 * lastKnownPresence } } }`). Solo chats individuales; un grupo no es un cliente. Solo llega de
 * los contactos a los que la cuenta se suscribió (`presenceSubscribe`, que Evolution hace en
 * `/chat/sendPresence`).
 */
export function evolutionPresence(
  items: Json[],
): { jid: string; alt?: string; state: 'composing' | 'recording' | 'paused' }[] {
  const out: { jid: string; alt?: string; state: 'composing' | 'recording' | 'paused' }[] = []
  for (const d of items) {
    const jid = asStr(d.id)
    if (!jid || jid.endsWith('@g.us') || jid.includes('@broadcast')) continue
    const presences = asObj(d.presences)
    const own = asObj(presences[jid])
    const first = Object.keys(own).length ? own : asObj(Object.values(presences)[0])
    const state = PRESENCE[asStr(first.lastKnownPresence)]
    // con chats por LID el participante puede venir con la otra forma (`@lid` ↔ número):
    // se entrega también para encontrar al cliente por cualquiera de las dos.
    const user = (j: string) => j.split('@')[0]?.split(':')[0] ?? ''
    const alt = Object.keys(presences).find(
      (k) => k !== jid && !k.endsWith('@g.us') && user(k) !== user(jid),
    )
    if (state) out.push({ jid, ...(alt ? { alt } : {}), state })
  }
  return out.slice(0, 20)
}

/** MESSAGES_UPDATE / SEND_MESSAGE / MESSAGES_DELETE / MESSAGES_EDITED → actualizaciones. */
export function evolutionUpdates(event: string, items: Json[]): MessageUpdate[] {
  const out: MessageUpdate[] = []
  for (const d of items) {
    const key = asObj(d.key)
    const id = asStr(d.keyId) || asStr(key.id) || asStr(d.id)
    if (!id) continue
    const fromMe = (d.fromMe ?? key.fromMe) === true
    if (event === 'messages.delete') {
      out.push({ kind: 'delete', id, fromMe })
    } else if (event === 'messages.edited') {
      // 2.3.7 envía el `protocolMessage` tal cual; versiones anteriores, el upsert completo.
      const upd = upsertAsUpdate(d) ?? protocolUpdate(d)
      if (upd) out.push(upd)
    } else if (event === 'send.message') {
      out.push({ kind: 'status', id, status: 'sent' })
    } else {
      const raw = String(d.status ?? asObj(d.update).status ?? '')
      if (raw === 'DELETED') {
        out.push({ kind: 'delete', id, fromMe })
        continue
      }
      const status = STATUS[raw]
      // la confirmación de un mensaje propio trae el LID del dispositivo que lo recibió.
      const lid = fromMe ? lidFromJid(asStr(d.remoteJid) || asStr(key.remoteJid)) : null
      if (status) out.push({ kind: 'status', id, status, ...(lid ? { lid } : {}) })
    }
  }
  return out
}

/** Contactos de una vCard (FN y TEL), sin otros campos (ni fotos ni notas). */
export function parseVcard(vcard: string): { name: string; phones: string[] } {
  const lines = vcard.replace(/\r\n[ \t]/g, '').split(/\r?\n/)
  let name = ''
  const phones: string[] = []
  for (const line of lines) {
    const [rawKey, ...rest] = line.split(':')
    const value = rest.join(':').trim()
    const k = (rawKey ?? '').toUpperCase()
    if (k === 'FN' || k.startsWith('FN;')) name = value
    else if (k.startsWith('TEL') || k.includes('.TEL')) {
      const waid = /waid=(\d+)/i.exec(rawKey ?? '')?.[1]
      const phone = waid ? `+${waid}` : value
      if (phone && phones.length < 10) phones.push(phone.slice(0, 40))
    }
  }
  return { name: name.slice(0, 120), phones }
}

type Parsed = Omit<InboundMessage, 'tenantId' | 'channelId'>

/**
 * Completa lo que `parseMessage` no extrae (sin reescribirlo): sticker con su archivo, contactos
 * (vCard), nombre/dirección del lugar y el id del mensaje citado.
 */
export function enrichEvolutionMessage(data: Json, m: Parsed): Parsed {
  const msg = asObj(data.message)
  const out: Parsed = { ...m }
  const sticker = asObj(msg.stickerMessage)
  if (Object.keys(sticker).length) {
    out.type = 'sticker'
    out.mediaRef = { id: m.messageId, mimeType: asStr(sticker.mimetype) || 'image/webp' }
  }
  const single = asObj(msg.contactMessage)
  const many = asObj(msg.contactsArrayMessage)
  const cards = Object.keys(single).length
    ? [single]
    : Array.isArray(many.contacts)
      ? many.contacts.map(asObj)
      : []
  if (cards.length) {
    out.contacts = cards.slice(0, 10).map((c) => {
      const v = parseVcard(asStr(c.vcard))
      return {
        name: v.name || asStr(c.displayName) || 'Contacto',
        phones: v.phones,
        organization: null,
      }
    })
    if (!out.text)
      out.text = `[El usuario compartió el contacto de: ${out.contacts[0]?.name ?? 'contacto'}]`
  }
  const loc = asObj(msg.locationMessage ?? msg.liveLocationMessage)
  if (Object.keys(loc).length) {
    out.locationName = asStr(loc.name) || null
    out.locationAddress = asStr(loc.address) || null
  }
  // Cita: `contextInfo.stanzaId` del tipo de mensaje que sea; también quién escribió lo
  // citado (`participant`) y las menciones (`mentionedJid`), para el copiloto del equipo.
  for (const v of Object.values(msg)) {
    const ctx = asObj(asObj(v).contextInfo)
    const stanza = asStr(ctx.stanzaId)
    const mentioned = Array.isArray(ctx.mentionedJid)
      ? ctx.mentionedJid.map(asStr).filter(Boolean).slice(0, 20)
      : []
    if (mentioned.length) out.mentions = mentioned
    if (stanza) {
      out.quotedId = stanza
      const participant = asStr(ctx.participant)
      if (participant) out.quotedParticipant = participant
      break
    }
  }
  // Evolution 2.3.8: en un texto simple (`conversation`) el
  // `contextInfo` llega FUERA de `message`, al lado (`data.contextInfo`), con las menciones y la cita.
  // Sin esto, la mención a la línea en un grupo se perdía (`copilot_ignored not_addressed`).
  const top = asObj(data.contextInfo)
  if (!out.mentions?.length && Array.isArray(top.mentionedJid)) {
    const mentioned = top.mentionedJid.map(asStr).filter(Boolean).slice(0, 20)
    if (mentioned.length) out.mentions = mentioned
  }
  if (!out.quotedId && asStr(top.stanzaId)) {
    out.quotedId = asStr(top.stanzaId)
    const participant = asStr(top.participant)
    if (participant) out.quotedParticipant = participant
  }
  return out
}
