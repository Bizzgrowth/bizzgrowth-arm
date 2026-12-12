import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { WEBHOOK_SECRET_PREFIX, WEBHOOK_SIGNATURE_TOLERANCE_SECONDS } from '@inmobiliaria/contracts'

/*
 * Firma de los webhooks salientes (estilo Stripe):
 *   X-Inmo-Signature: t=<unix s>,v1=<hex>[,v1=<hex del secreto anterior>]
 *   hex = HMAC-SHA256(secreto completo `whsec_…`, `${t}.${cuerpo crudo}`)
 * El receptor recalcula con SU secreto, compara en tiempo constante contra cualquier `v1` y
 * rechaza `t` fuera de ±WEBHOOK_SIGNATURE_TOLERANCE_SECONDS (anti-repetición).
 */

export function generateWebhookSecret(): { secret: string; prefix: string } {
  const hex = randomBytes(32).toString('hex')
  return { secret: `${WEBHOOK_SECRET_PREFIX}${hex}`, prefix: hex.slice(0, 8) }
}

export function computeSignature(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}

/** Valor de la cabecera con una firma por secreto vigente (el actual primero). */
export function signatureHeader(secrets: readonly string[], timestamp: number, body: string) {
  return [
    `t=${timestamp}`,
    ...secrets.map((s) => `v1=${computeSignature(s, timestamp, body)}`),
  ].join(',')
}

/**
 * Verificación (la misma lógica que se documenta al cliente). `now` en segundos.
 * Devuelve false si falta algo, la firma no coincide o el tiempo está fuera de tolerancia.
 */
export function verifySignature(
  secret: string,
  header: string | null | undefined,
  body: string,
  now = Math.floor(Date.now() / 1000),
  toleranceSeconds = WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
): boolean {
  if (!header) return false
  let t: number | null = null
  const v1: string[] = []
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2)
    if (k === 't' && v && /^\d+$/.test(v)) t = Number(v)
    if (k === 'v1' && v) v1.push(v)
  }
  if (t === null || v1.length === 0) return false
  if (Math.abs(now - t) > toleranceSeconds) return false
  const expected = Buffer.from(computeSignature(secret, t, body), 'hex')
  return v1.some((sig) => {
    const got = Buffer.from(sig, 'hex')
    return got.length === expected.length && timingSafeEqual(got, expected)
  })
}
