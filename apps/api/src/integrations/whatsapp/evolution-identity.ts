import { EMPTY_IDENTITY, lidFromJid, phoneFromPnJid, type WhatsappIdentity } from './identity'

/*
 * identidad del remitente en un `messages.upsert` de Evolution API v2.3.x (Baileys).
 *
 * Lo que puede traer `data.key` (comprobado en producción con v2.3.7 y en el código de Baileys):
 *  - `remoteJid`: el chat. `…@s.whatsapp.net` (teléfono) o `…@lid` (número oculto); `@g.us` grupo.
 *  - `remoteJidAlt` (Baileys 7): la OTRA forma del mismo chat (`@lid` ↔ `@s.whatsapp.net`).
 *  - `senderPn` / `senderLid` (Baileys 6.7.x): teléfono/LID del remitente de un chat 1:1.
 *  - `participant` / `participantAlt` / `participantPn` / `participantLid`: lo mismo en grupos.
 *  - `addressingMode`: `lid` | `pn` (solo informativo).
 * Muchas veces NO viene ningún alterno (`{"remoteJid":"…@lid","addressingMode":"lid"}`): el lead
 * queda solo con su LID hasta que algún mensaje posterior, el cliente o un asesor dé el número.
 *
 * En los mensajes propios (`fromMe`, escritos desde el celular) `senderPn`/`senderLid` pueden
 * ser los del NÚMERO DE LA INMOBILIARIA: ahí solo se usa la forma alterna del chat.
 */

type Json = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** `senderPn`/`participantPn` pueden venir como JID o solo con los dígitos. */
const pn = (v: string): string => (/^\d{8,15}$/.test(v) ? `${v}@s.whatsapp.net` : v)

/** Primer teléfono y primer LID entre varios JID candidatos. */
function pick(jids: string[]): WhatsappIdentity {
  const out: WhatsappIdentity = { ...EMPTY_IDENTITY }
  for (const jid of jids) {
    if (!jid) continue
    out.phone ??= phoneFromPnJid(jid)
    out.lid ??= lidFromJid(jid)
  }
  return out
}

/** Identidad del cliente (o del integrante, en grupos) de la clave de un mensaje de Evolution. */
export function evolutionSenderIdentity(key: Json, isGroup: boolean): WhatsappIdentity {
  const fromMe = key.fromMe === true
  if (isGroup) {
    return pick([
      str(key.participant),
      str(key.participantAlt),
      pn(str(key.participantPn)),
      str(key.participantLid),
    ])
  }
  return pick([
    str(key.remoteJid),
    str(key.remoteJidAlt),
    ...(fromMe ? [] : [pn(str(key.senderPn)), str(key.senderLid)]),
  ])
}
