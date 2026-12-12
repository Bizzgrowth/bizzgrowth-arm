import { isBsuid, type WhatsappIdentity } from './identity'
import { toE164 } from './phone'

/*
 * identidad del remitente en un webhook `messages` de la WhatsApp Cloud API (Meta).
 * Documentación oficial (developers.facebook.com/documentation/business-messaging/whatsapp/
 * business-scoped-user-ids), vigente desde abril de 2026:
 *  - `messages[].from` y `contacts[].wa_id`: teléfono. "Puede omitirse" si el cliente adoptó un
 *    nombre de usuario, salvo que le hayamos escrito/llamado (o él a nosotros) en los últimos
 *    30 días desde ese número de negocio o esté en la libreta de contactos.
 *  - `messages[].from_user_id` y `contacts[].user_id`: BSUID (siempre).
 *  - `contacts[].profile.username`: nombre de usuario (solo si lo adoptó; lo puede cambiar).
 *  - `contacts[].profile.name`: nombre del perfil.
 */

type Json = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})

export interface MetaSender {
  identity: WhatsappIdentity
  name: string | null
  /** `@usuario` para mostrar (no identifica). */
  username: string | null
}

export function metaSenderIdentity(message: Json, contacts: Json[]): MetaSender {
  const waFrom = str(message.from)
  const userId = str(message.from_user_id)
  const contact =
    contacts.find(
      (c) => (userId && str(c.user_id) === userId) || (waFrom && str(c.wa_id) === waFrom),
    ) ?? (contacts.length === 1 ? contacts[0] : undefined)
  const waId = waFrom || str(contact?.wa_id)
  const bsuid = userId || str(contact?.user_id)
  const profile = obj(contact?.profile)
  const username = str(profile.username).replace(/^@+/, '')
  return {
    identity: {
      phone: waId ? toE164(waId) : null,
      lid: null,
      bsuid: isBsuid(bsuid) ? bsuid : null,
    },
    name: str(profile.name) || null,
    username: username ? `@${username}` : null,
  }
}
