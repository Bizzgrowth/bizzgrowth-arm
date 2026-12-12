import { createHmac, hkdfSync } from 'node:crypto'
import type { ChannelType } from '@inmobiliaria/contracts'
import type { Env } from '../../config/env'
import { identityKeys } from '../../integrations/whatsapp/identity'

/*
 * HUELLA DE UN CONTACTO: para reconocer a un titular que revocó la autorización o cuyos
 * datos se suprimieron SIN guardar su teléfono ni su id de Instagram/Messenger.
 *
 *   huella = "v1:" + HMAC-SHA256(clave, `${tenantId}:${canal}:${identidad}`)
 *
 * Clave derivada por HKDF de APP_ENCRYPTION_KEY (contexto propio, distinta de la de cifrado).
 * Un SHA-256 sin clave no basta: los celulares colombianos se recorren por fuerza bruta en
 * segundos. Rotación: mientras la clave anterior siga en APP_ENCRYPTION_KEY_PREVIOUS, las huellas
 * viejas se reconocen (se prueban todas las claves); al retirarla, las huellas de contactos que
 * no volvieron a escribir dejan de reconocerse.
 */

export type HashKeyEnv = Pick<Env, 'APP_ENCRYPTION_KEY' | 'APP_ENCRYPTION_KEY_PREVIOUS'>

const derived = new Map<string, Buffer>()

function deriveKey(secret: string): Buffer {
  const hit = derived.get(secret)
  if (hit) return hit
  const key = Buffer.from(
    hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'inmobiliaria-v2', 'contact-hash:v1', 32),
  )
  derived.set(secret, key)
  return key
}

/** Claves vigente y anteriores (en ese orden). */
export function contactHashKeys(env: HashKeyEnv): Buffer[] {
  return [env.APP_ENCRYPTION_KEY, ...env.APP_ENCRYPTION_KEY_PREVIOUS].map(deriveKey)
}

/** Identidad de un contacto en su canal: teléfono E.164 (WhatsApp) o IGSID/PSID. */
export interface ContactIdentity {
  channel: ChannelType
  id: string
}

export function contactHash(key: Buffer, tenantId: string, identity: ContactIdentity): string {
  const mac = createHmac('sha256', key)
    .update(`${tenantId}:${identity.channel}:${identity.id.trim()}`, 'utf8')
    .digest('hex')
  return `v1:${mac}`
}

/** Huella con la clave vigente y con cada clave anterior (para buscar). */
export function contactHashes(
  keys: readonly Buffer[],
  tenantId: string,
  identity: ContactIdentity,
): string[] {
  return keys.map((k) => contactHash(k, tenantId, identity))
}

/**
 * Identidades de un lead: la de su canal y, si dio teléfono, también la de WhatsApp. un
 * lead de WhatsApp con número oculto se identifica además por su LID (`…@lid` y el `+lid…`
 * heredado) o su BSUID.
 */
export function leadIdentities(lead: {
  channel: string
  phone: string | null
  channelUserId: string | null
  whatsappLid?: string | null
  whatsappBsuid?: string | null
}): ContactIdentity[] {
  const out: ContactIdentity[] = []
  if (lead.channel !== 'whatsapp' && lead.channelUserId) {
    out.push({ channel: lead.channel as ChannelType, id: lead.channelUserId })
  }
  const keys = identityKeys({
    phone: lead.phone,
    lid: lead.whatsappLid ?? null,
    bsuid: lead.whatsappBsuid ?? null,
  })
  for (const id of keys) out.push({ channel: 'whatsapp', id })
  return out
}
