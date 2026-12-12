import http from 'node:http'
import https from 'node:https'
import { pinnedLookup } from '../../integrations/runtime-media'
import {
  assertWebhookUrlShape,
  type ResolvedAddress,
  resolveSafeTarget,
  type TargetPolicy,
} from '../webhooks-out/ssrf'

/*
 * GET con protección SSRF ESTRICTA para la vista previa de enlaces:
 *  - Cada salto (también cada redirección, máx. 3) pasa por `assertWebhookUrlShape` (https, sin
 *    credenciales, sin nombres internos) y `resolveSafeTarget` (TODAS las IP públicas: nada de
 *    127/8, 10/8, 172.16/12, 192.168/16, 169.254/16 —metadatos de nube—, CGNAT, ULA, link-local…).
 *  - La conexión va a la IP YA validada (`pinnedLookup`): sin DNS rebinding.
 *  - Solo puertos 443 (o 80 con la excepción local de desarrollo), tope de bytes y de tiempo, sin
 *    cookies ni cabeceras propias (solo un User-Agent genérico), sin descompresión.
 */

export interface SafeFetchResult {
  url: string
  status: number
  contentType: string
  body: Uint8Array
}

export interface SafeFetchOptions {
  policy: TargetPolicy
  maxBytes: number
  timeoutMs: number
  accept: string
}

const MAX_REDIRECTS = 3

function getOnce(
  url: URL,
  addresses: ResolvedAddress[],
  opts: SafeFetchOptions,
): Promise<{
  status: number
  location: string | null
  contentType: string
  body: Uint8Array
} | null> {
  const client = url.protocol === 'https:' ? https : http
  return new Promise((resolve) => {
    let settled = false
    const finish = (v: Awaited<ReturnType<typeof getOnce>>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(v)
    }
    const req = client.request(
      url,
      {
        method: 'GET',
        lookup: pinnedLookup(addresses),
        agent: false,
        headers: {
          accept: opts.accept,
          'user-agent': 'Mozilla/5.0 (compatible; VistaPreviaEnlaces/1.0)',
          'accept-encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        const contentType = String(res.headers['content-type'] ?? '').toLowerCase()
        if (status >= 300 && status < 400) {
          res.destroy()
          finish({
            status,
            location: res.headers.location ?? null,
            contentType,
            body: new Uint8Array(),
          })
          return
        }
        if (
          status < 200 ||
          status >= 300 ||
          Number(res.headers['content-length'] ?? 0) > opts.maxBytes
        ) {
          res.destroy()
          finish(null)
          return
        }
        const chunks: Buffer[] = []
        let read = 0
        res.on('data', (chunk: Buffer) => {
          read += chunk.length
          // Para HTML basta el principio (las etiquetas `og:` van en <head>): se corta sin error.
          if (read > opts.maxBytes) {
            chunks.push(chunk.subarray(0, Math.max(0, opts.maxBytes - (read - chunk.length))))
            res.destroy()
            finish({
              status,
              location: null,
              contentType,
              body: new Uint8Array(Buffer.concat(chunks)),
            })
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () =>
          finish({
            status,
            location: null,
            contentType,
            body: new Uint8Array(Buffer.concat(chunks)),
          }),
        )
        res.on('error', () => finish(null))
      },
    )
    const timer = setTimeout(() => req.destroy(new Error('timeout')), opts.timeoutMs)
    req.on('error', () => finish(null))
    req.end()
  })
}

/** GET siguiendo como mucho 3 redirecciones, validando CADA destino. null ante cualquier fallo. */
export async function safeFetch(
  raw: string,
  opts: SafeFetchOptions,
): Promise<SafeFetchResult | null> {
  let current = raw
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let url: URL
    let addresses: ResolvedAddress[]
    try {
      url = assertWebhookUrlShape(current, opts.policy)
      if (url.port && url.port !== '443' && !(opts.policy.allowLocal && url.protocol === 'http:')) {
        return null
      }
      addresses = await resolveSafeTarget(url.hostname, opts.policy)
    } catch {
      return null
    }
    const res = await getOnce(url, addresses, opts)
    if (!res) return null
    if (res.status >= 300 && res.status < 400) {
      if (!res.location) return null
      try {
        current = new URL(res.location, url).toString()
      } catch {
        return null
      }
      continue
    }
    return { url: url.toString(), status: res.status, contentType: res.contentType, body: res.body }
  }
  return null
}
