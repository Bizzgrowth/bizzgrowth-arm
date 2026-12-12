import type { LookupAddress, LookupOptions } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import {
  assertWebhookUrlShape,
  type ResolvedAddress,
  resolveSafeTarget,
  type TargetPolicy,
  UnsafeWebhookTargetError,
} from './ssrf'

/*
 * Envío HTTP de un webhook con la IP FIJADA a la que se validó (sin DNS rebinding), sin
 * seguir redirecciones, con tiempo máximo total y leyendo como mucho 64 KB de la respuesta
 * (que se descarta: no se guarda el cuerpo del cliente).
 */

export interface WebhookRequest {
  url: string
  body: string
  headers: Record<string, string>
  timeoutMs: number
  policy: TargetPolicy
}

export interface WebhookResponse {
  ok: boolean
  /** Código HTTP (null = sin respuesta). */
  status: number | null
  durationMs: number
  /** Motivo legible y sin datos internos (null si ok). */
  error: string | null
}

export type WebhookSender = (req: WebhookRequest) => Promise<WebhookResponse>

const MAX_RESPONSE_BYTES = 64 * 1024

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void

function pinnedLookup(addresses: ResolvedAddress[]) {
  return (_host: string, options: LookupOptions, cb: LookupCallback) => {
    const first = addresses[0]
    if (!first) {
      cb(Object.assign(new Error('sin direcciones'), { code: 'ENOTFOUND' }), '')
      return
    }
    if (options.all)
      cb(
        null,
        addresses.map((a) => ({ address: a.address, family: a.family })),
      )
    else cb(null, first.address, first.family)
  }
}

function describeError(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  switch (code) {
    case 'ETIMEDOUT':
    case 'WEBHOOK_TIMEOUT':
      return 'Tiempo de espera agotado'
    case 'ECONNREFUSED':
      return 'Conexión rechazada por el destino'
    case 'ECONNRESET':
    case 'EPIPE':
      return 'El destino cerró la conexión'
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'No se pudo resolver el dominio'
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Destino inalcanzable'
    case 'CERT_HAS_EXPIRED':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return 'Certificado TLS inválido'
    default:
      return 'Error de red al enviar'
  }
}

export const httpWebhookSender: WebhookSender = async (req) => {
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  let url: URL
  let addresses: ResolvedAddress[]
  try {
    url = assertWebhookUrlShape(req.url, req.policy)
    addresses = await resolveSafeTarget(url.hostname, req.policy)
  } catch (err) {
    const msg = err instanceof UnsafeWebhookTargetError ? err.message : 'URL inválida'
    return { ok: false, status: null, durationMs: elapsed(), error: `Destino bloqueado: ${msg}` }
  }
  const client = url.protocol === 'https:' ? https : http
  return new Promise<WebhookResponse>((resolve) => {
    let settled = false
    const finish = (r: WebhookResponse) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(r)
    }
    const request = client.request(
      url,
      {
        method: 'POST',
        headers: { ...req.headers, 'Content-Length': Buffer.byteLength(req.body).toString() },
        lookup: pinnedLookup(addresses),
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0
        let read = 0
        res.on('data', (chunk: Buffer) => {
          read += chunk.length
          if (read > MAX_RESPONSE_BYTES) res.destroy()
        })
        const done = () => {
          const ok = status >= 200 && status < 300
          finish({
            ok,
            status,
            durationMs: elapsed(),
            error: ok
              ? null
              : status >= 300 && status < 400
                ? `Redirección no permitida (HTTP ${status})`
                : `El destino respondió HTTP ${status}`,
          })
        }
        res.on('end', done)
        res.on('close', done)
        res.on('error', done)
      },
    )
    const timer = setTimeout(() => {
      request.destroy(Object.assign(new Error('timeout'), { code: 'WEBHOOK_TIMEOUT' }))
    }, req.timeoutMs)
    request.on('error', (err) =>
      finish({ ok: false, status: null, durationMs: elapsed(), error: describeError(err) }),
    )
    request.end(req.body)
  })
}
