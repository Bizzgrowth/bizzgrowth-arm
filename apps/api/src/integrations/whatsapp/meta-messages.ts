import type { InboundMessage, MessageUpdate } from './types'

/*
 * Meta Cloud API — lo que el webhook trae además de los mensajes, según la referencia
 * oficial (`webhooks/reference/messages/{status,reaction,contacts,location,unsupported}`):
 *  - `value.statuses[]` { id, status: sent|delivered|read|failed|played }.
 *  - Mensaje `type: reaction` { reaction: { message_id, emoji? } } (sin emoji = la quitó).
 *  - `context.id` = mensaje citado; `contacts[]` (name.formatted_name, phones[].phone|wa_id);
 *    `location.name/address`.
 *  - `type: unsupported` con `unsupported.type = edit`: el cliente editó un mensaje; Meta NO
 *    manda el texto nuevo ni el id del original, así que solo queda registrado como no soportado.
 * La Cloud API no notifica los mensajes eliminados por el cliente (no documentado).
 */

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')

const STATUS: Record<string, 'sent' | 'delivered' | 'read' | 'failed'> = {
  sent: 'sent',
  delivered: 'delivered',
  read: 'read',
  played: 'read',
  failed: 'failed',
}

export function metaStatusUpdates(value: Json): MessageUpdate[] {
  const list = Array.isArray(value.statuses) ? value.statuses.map(asObj) : []
  const out: MessageUpdate[] = []
  for (const s of list) {
    const id = asStr(s.id)
    const status = STATUS[asStr(s.status)]
    if (id && status) out.push({ kind: 'status', id, status })
  }
  return out
}

/** Reacción del cliente → actualización del mensaje (no es un mensaje nuevo). */
export function metaMessageAsUpdate(m: Json): MessageUpdate | null {
  if (asStr(m.type) !== 'reaction') return null
  const r = asObj(m.reaction)
  const id = asStr(r.message_id)
  if (!id) return null
  return { kind: 'reaction', id, emoji: asStr(r.emoji) || null, fromMe: false }
}

type Extras = Pick<InboundMessage, 'quotedId' | 'contacts' | 'locationName' | 'locationAddress'> & {
  text?: string
  type?: InboundMessage['type']
}

/** Cita, contactos y nombre/dirección del lugar. */
export function metaMessageExtras(m: Json): Extras {
  const out: Extras = {}
  const ctx = asStr(asObj(m.context).id)
  if (ctx) out.quotedId = ctx
  if (asStr(m.type) === 'contacts' && Array.isArray(m.contacts)) {
    const contacts = m.contacts.slice(0, 10).map((raw) => {
      const c = asObj(raw)
      const phones = (Array.isArray(c.phones) ? c.phones.map(asObj) : [])
        .map((p) => (asStr(p.wa_id) ? `+${asStr(p.wa_id)}` : asStr(p.phone)))
        .filter(Boolean)
        .slice(0, 10)
      return {
        name: asStr(asObj(c.name).formatted_name).slice(0, 120) || 'Contacto',
        phones,
        organization: asStr(asObj(c.org).company) || null,
      }
    })
    out.contacts = contacts
    out.type = 'text'
    out.text = `[El usuario compartió el contacto de: ${contacts[0]?.name ?? 'contacto'}]`
  }
  if (asStr(m.type) === 'location') {
    const l = asObj(m.location)
    out.locationName = asStr(l.name) || null
    out.locationAddress = asStr(l.address) || null
  }
  return out
}
