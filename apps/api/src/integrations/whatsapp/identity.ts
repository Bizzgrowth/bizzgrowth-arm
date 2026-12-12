import { normalizePhone } from '@inmobiliaria/contracts'

/*
 * IDENTIDAD DE UN CLIENTE DE WHATSAPP. Un mismo cliente puede llegar con:
 *  - su TELÉFONO E.164 (`+573001234567`): lo de siempre;
 *  - su LID (Evolution/Baileys, `15612843692170@lid`): identificador de WhatsApp que oculta el
 *    número (perfiles con número oculto, comunidades, cuentas con nombre de usuario). Estable
 *    por cuenta de WhatsApp; con él se le puede responder, pero no llamar;
 *  - su BSUID (Meta Cloud API, `CO.13491208655302741918`): id del usuario POR portafolio de
 *    negocio. Meta lo envía en todos los webhooks desde abril de 2026 y omite el teléfono si el
 *    cliente adoptó un nombre de usuario.
 * El nombre de usuario (`@usuario`) NO identifica: el cliente lo cambia cuando quiera. Se guarda
 * solo para mostrarlo (`leads.channel_handle`). Ver docs/arquitectura/INTEGRACIONES.md §17.
 *
 * CLAVE DEL REMITENTE (`InboundMessage.from` en WhatsApp, `phone` de los trabajos y la traza):
 * el teléfono si se conoce; si no, el JID `<dígitos>@lid` o el BSUID. Sirve a la vez de clave
 * estable y de dirección de envío (Evolution acepta el JID; Meta el BSUID como `recipient`).
 * Nunca es un teléfono falso: el `+lid<dígitos>` de v1 se reconoce solo por compatibilidad.
 */

export interface WhatsappIdentity {
  /** E.164 o null si WhatsApp lo ocultó. */
  phone: string | null
  /** LID sin sufijo (solo dígitos) o null. */
  lid: string | null
  /** BSUID de Meta (`CO.123…`, `CO.ENT.123…`) o null. */
  bsuid: string | null
}

export const EMPTY_IDENTITY: WhatsappIdentity = { phone: null, lid: null, bsuid: null }

const LID_JID = /^(\d{5,25})(?::\d+)?@lid$/
const LEGACY_LID = /^\+lid(\d{5,25})$/
const BSUID = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{5,64}$/

/** `15612843692170@lid` (o `…:12@lid`, con dispositivo) → `15612843692170`. */
export function lidFromJid(jid: string | null | undefined): string | null {
  return jid ? (LID_JID.exec(jid.trim())?.[1] ?? null) : null
}

/** JID de envío de un LID. */
export const lidJid = (lid: string) => `${lid}@lid`

export function isBsuid(value: string | null | undefined): boolean {
  return Boolean(value && BSUID.test(value.trim()))
}

/** E.164 de un JID de teléfono (`573001234567@s.whatsapp.net`, `…:3@s.whatsapp.net`, `@c.us`). */
export function phoneFromPnJid(jid: string | null | undefined): string | null {
  const m = jid ? /^(\d{6,15})(?::\d+)?@(s\.whatsapp\.net|c\.us)$/.exec(jid.trim()) : null
  return m ? normalizePhone(`+${m[1]}`) : null
}

/** Clave del remitente: teléfono › JID del LID › BSUID (null si no hay ninguno). */
export function senderKey(id: WhatsappIdentity): string | null {
  if (id.phone) return id.phone
  if (id.lid) return lidJid(id.lid)
  return id.bsuid
}

/**
 * Identidad a partir de una clave (`from` de un trabajo, `phone` de la traza o de un contacto
 * excluido). Acepta E.164, `<dígitos>@lid`, el `+lid<dígitos>` heredado y BSUID.
 */
export function parseSenderKey(key: string | null | undefined): WhatsappIdentity {
  const k = key?.trim() ?? ''
  if (!k) return { ...EMPTY_IDENTITY }
  const lid = lidFromJid(k) ?? LEGACY_LID.exec(k)?.[1] ?? null
  if (lid) return { phone: null, lid, bsuid: null }
  if (isBsuid(k)) return { phone: null, lid: null, bsuid: k }
  const phone = phoneFromPnJid(k) ?? (k.startsWith('+') ? normalizePhone(k) : null)
  return { phone, lid: null, bsuid: null }
}

/** ¿La clave NO es un teléfono (LID o BSUID)? */
export function isHiddenNumberKey(key: string | null | undefined): boolean {
  const id = parseSenderKey(key)
  return !id.phone && Boolean(id.lid || id.bsuid)
}

/** Une dos lecturas de la misma identidad (lo conocido gana a lo vacío). */
export function mergeIdentity(a: WhatsappIdentity, b: Partial<WhatsappIdentity>): WhatsappIdentity {
  return {
    phone: a.phone ?? b.phone ?? null,
    lid: a.lid ?? b.lid ?? null,
    bsuid: a.bsuid ?? b.bsuid ?? null,
  }
}

export const hasIdentity = (id: WhatsappIdentity) => Boolean(id.phone || id.lid || id.bsuid)

/**
 * Claves de huella/exclusión de una identidad: teléfono, `<lid>@lid`, el `+lid<lid>`
 * heredado (las revocaciones anteriores se guardaron con él) y BSUID.
 */
export function identityKeys(id: Partial<WhatsappIdentity>): string[] {
  const out: string[] = []
  if (id.phone) out.push(id.phone)
  if (id.lid) out.push(lidJid(id.lid), `+lid${id.lid}`)
  if (id.bsuid) out.push(id.bsuid)
  return out
}

/** Dirección de WhatsApp de un lead para escribirle (proactivos, respuestas del panel). */
export function leadWhatsappAddress(lead: {
  phone: string | null
  whatsappLid?: string | null
  whatsappBsuid?: string | null
}): string | null {
  return senderKey({
    phone: lead.phone,
    lid: lead.whatsappLid ?? null,
    bsuid: lead.whatsappBsuid ?? null,
  })
}
