import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { isWeakVoicePin } from '@inmobiliaria/contracts'
import type { Cipher } from '../../lib/crypto'

/*
 * Secretos de las llamadas al copiloto:
 *   - PIN personal: HMAC-SHA-256 con una clave DERIVADA del secreto del servidor (como los códigos
 *     de vinculación, pairing.ts) y la inmobiliaria + persona: el mismo PIN de dos personas da dos
 *     hashes distintos y una copia de la base no basta para probarlos (falta la clave).
 *   - Secreto de las herramientas: 32 bytes al azar; viaja en la cabecera `x-copilot-voice-secret`
 *     (en ElevenLabs se guarda como «secret»); en la base, CIFRADO (AES-GCM de `cipher`, AAD =
 *     inmobiliaria + uso). Se compara en tiempo constante.
 *   - Secreto del webhook post-llamada: lo genera ElevenLabs; se guarda cifrado igual.
 */

export const TOOL_SECRET_HEADER = 'x-copilot-voice-secret'

const pinKey = (serverSecret: string) =>
  createHmac('sha256', serverSecret).update('inmo:copilot-voice-pin:v1').digest()

export const pinHash = (serverSecret: string, tenantId: string, memberId: string, pin: string) =>
  createHmac('sha256', pinKey(serverSecret)).update(`${tenantId}:${memberId}:${pin}`).digest('hex')

export function pinMatches(hash: string, candidate: string): boolean {
  const a = Buffer.from(hash, 'hex')
  const b = Buffer.from(candidate, 'hex')
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b)
}

/** PIN de 6 dígitos al azar (CSPRNG), nunca uno obvio (123456, 000000…). */
export function randomPin(): string {
  for (;;) {
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0')
    if (!isWeakVoicePin(pin)) return pin
  }
}

/** Dígitos que la persona dijo (o el agente transcribió): «4 8 2-1» → «4821». */
export const pinDigits = (raw: unknown) =>
  typeof raw === 'string' || typeof raw === 'number' ? String(raw).replace(/\D/g, '') : ''

export const newToolSecret = () => randomBytes(32).toString('base64url')

type Which = 'tool' | 'post_call'
const aad = (tenantId: string, which: Which) => `${tenantId}:copilot_voice:${which}`

export const sealSecret = (cipher: Cipher, tenantId: string, which: Which, value: string) =>
  cipher.encrypt(value, aad(tenantId, which))

export function openSecret(
  cipher: Pick<Cipher, 'decrypt'>,
  tenantId: string,
  which: Which,
  sealed: string | null,
): string | null {
  if (!sealed) return null
  try {
    return cipher.decrypt(sealed, aad(tenantId, which))
  } catch {
    return null
  }
}

/** Compara la cabecera recibida con el secreto (huellas de igual largo, tiempo constante). */
export function secretEquals(received: string | undefined, expected: string | null): boolean {
  if (!received || !expected) return false
  const a = createHash('sha256').update(received).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}
