import { normalizePhone } from '@inmobiliaria/contracts'

/** Solo dígitos (formato que piden Evolution y Meta en `number`/`to`). */
export function digits(value: string): string {
  return value.replace(/\D/g, '')
}

/** E.164 a partir de un JID/dígitos/whatsapp:+…; null si no es un número válido. */
export function toE164(raw: string): string | null {
  const clean = raw.replace(/^whatsapp:/, '').replace(/@.*$/, '')
  if (!clean) return null
  const d = digits(clean)
  if (!d) return null
  return normalizePhone(`+${d}`)
}

/**
 * Teléfono E.164 de un JID de Evolution (`573001234567@s.whatsapp.net` → `+573001234567`).
 * Un JID `@lid` NO es un teléfono: devuelve null y su LID se lee con `lidFromJid`
 * (identity.ts). También null para grupos u otros JID.
 */
export function phoneFromJid(jid: string): string | null {
  if (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@c.us')) {
    const d = digits(jid.split('@')[0]?.split(':')[0] ?? '')
    return d ? `+${d}` : null
  }
  return null
}

/**
 * Dirección de envío de Evolution: JID (`…@lid`, `…@s.whatsapp.net`) tal cual; el `+lid…`
 * heredado de v1 → JID `@lid`; teléfonos → solo dígitos.
 */
export function evolutionAddress(to: string): string {
  if (to.includes('@')) return to
  if (to.startsWith('+lid')) return `${to.slice(4)}@lid`
  return digits(to)
}

/** Mismo número (comparación por dígitos, tolera +57/espacios). */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const da = digits(a)
  const db = digits(b)
  return da.length > 0 && da === db
}
