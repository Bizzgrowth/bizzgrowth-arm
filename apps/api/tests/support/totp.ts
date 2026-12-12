import { createHmac } from 'node:crypto'

/*
 * TOTP (RFC 6238: SHA-1, 6 dígitos, pasos de 30 s) para las pruebas de la verificación en dos
 * pasos. Better Auth acepta el paso actual y ±1, y cada código vale UNA vez por
 * usuario: las pruebas que verifican varias veces usan pasos distintos (`totpAt`).
 */

const STEP_SECONDS = 30

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  }
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

/** Paso TOTP actual. */
export const currentStep = () => Math.floor(Date.now() / 1000 / STEP_SECONDS)

/** Código del paso `step` para la URI `otpauth://…` (o el secreto en base32). */
export function totpAt(uriOrSecret: string, step: number): string {
  const secret = uriOrSecret.startsWith('otpauth:')
    ? (new URL(uriOrSecret).searchParams.get('secret') ?? '')
    : uriOrSecret
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const o = (h.at(-1) ?? 0) & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0')
}

/** Código del paso actual desplazado `offsetSteps` (Better Auth acepta -1, 0 y +1). */
export const totp = (uri: string, offsetSteps = 0) => totpAt(uri, currentStep() + offsetSteps)

/** Un código de 6 dígitos que NO vale ahora (distinto de los de los pasos -1, 0 y +1). */
export function wrongTotp(uri: string): string {
  const valid = new Set([-1, 0, 1].map((k) => totp(uri, k)))
  let n = Number(totp(uri))
  let code = ''
  do {
    n = (n + 1) % 1_000_000
    code = String(n).padStart(6, '0')
  } while (valid.has(code))
  return code
}

/**
 * Espera a que falten al menos `marginSeconds` para el próximo cambio de paso: las pruebas que
 * dependen de "qué pasos son válidos" no cruzan el borde a mitad de camino.
 */
export async function freshStep(marginSeconds = 12): Promise<void> {
  const into = (Date.now() / 1000) % STEP_SECONDS
  if (STEP_SECONDS - into >= marginSeconds) return
  await new Promise((r) => setTimeout(r, (STEP_SECONDS - into) * 1000 + 50))
}
