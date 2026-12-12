import { createHmac } from 'node:crypto'
import { WEBHOOK_SECRET_RE } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { webhookBackoffMs } from '../../../src/modules/webhooks-out/dispatcher'
import {
  computeSignature,
  generateWebhookSecret,
  signatureHeader,
  verifySignature,
} from '../../../src/modules/webhooks-out/signature'

const body = '{"id":"evt_1","type":"lead.created","data":{"leadId":"x"}}'

describe('firma HMAC-SHA256', () => {
  it('secreto whsec_ + 64 hex y prefijo de 8', () => {
    const { secret, prefix } = generateWebhookSecret()
    expect(secret).toMatch(WEBHOOK_SECRET_RE)
    expect(secret.slice(6, 14)).toBe(prefix)
  })

  it('cabecera t=…,v1=… = HMAC(secreto, "t.cuerpo") (lo que documentamos al cliente)', () => {
    const { secret } = generateWebhookSecret()
    const header = signatureHeader([secret], 1_700_000_000, body)
    const expected = createHmac('sha256', secret).update(`1700000000.${body}`).digest('hex')
    expect(header).toBe(`t=1700000000,v1=${expected}`)
    expect(verifySignature(secret, header, body, 1_700_000_100)).toBe(true)
  })

  it('rechaza cuerpo alterado, otro secreto, cabecera rota y tiempo fuera de tolerancia', () => {
    const { secret } = generateWebhookSecret()
    const other = generateWebhookSecret().secret
    const header = signatureHeader([secret], 1_700_000_000, body)
    expect(verifySignature(secret, header, `${body} `, 1_700_000_000)).toBe(false)
    expect(verifySignature(other, header, body, 1_700_000_000)).toBe(false)
    expect(verifySignature(secret, 'v1=abc', body, 1_700_000_000)).toBe(false)
    expect(verifySignature(secret, null, body, 1_700_000_000)).toBe(false)
    expect(verifySignature(secret, header, body, 1_700_000_301)).toBe(false)
    expect(verifySignature(secret, header, body, 1_699_999_699)).toBe(false)
  })

  it('tras rotar se firman ambos: cualquiera de los dos secretos verifica', () => {
    const nuevo = generateWebhookSecret().secret
    const viejo = generateWebhookSecret().secret
    const header = signatureHeader([nuevo, viejo], 1_700_000_000, body)
    expect(header.split(',')).toHaveLength(3)
    expect(verifySignature(nuevo, header, body, 1_700_000_000)).toBe(true)
    expect(verifySignature(viejo, header, body, 1_700_000_000)).toBe(true)
    expect(header).toContain(computeSignature(viejo, 1_700_000_000, body))
  })
})

describe('backoff de reintentos', () => {
  it('1 min · 3^(n-1) con tope de 12 h (sin jitter en 0,5)', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => webhookBackoffMs(n, 0.5) / 60_000)).toEqual([
      1, 3, 9, 27, 81, 243, 720, 720,
    ])
    expect(webhookBackoffMs(1, 0)).toBe(54_000)
    expect(webhookBackoffMs(1, 1)).toBe(66_000)
  })
})
