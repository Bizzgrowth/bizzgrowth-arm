import type { LookupAddress, LookupOptions } from 'node:dns'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { mediaAccessOf } from '../lib/media-access'
import {
  assertWebhookUrlShape,
  type ResolvedAddress,
  resolveSafeTarget,
  type TargetPolicy,
} from '../modules/webhooks-out/ssrf'
import { isSafeKey, type StorageService } from './storage'

/*
 * Multimedia que el SERVIDOR lee o entrega a un proveedor (SEC-06, revisión 2026-11):
 * fotos/videos de propiedades que el bot envía por WhatsApp/Instagram/Messenger, documentos
 * del RAG.
 *
 *  - URL del almacenamiento propio (`/media/<clave>`, relativa o absoluta): la clave debe ser
 *    segura, no estar prohibida (`source.*`, `.tus`…, `mediaAccessOf ≠ denied`) y ser del
 *    PROPIO tenant (`<tenantId>/…`) o de las fotos compartidas del seed (`seed/…`, solo lo
 *    público). Lo no público del propio tenant solo si el llamador lo pide (`allowPrivate`:
 *    el RAG lee sus documentos); nunca se le entrega a un cliente.
 *  - URL externa: misma protección SSRF que los webhooks salientes (`webhooks-out/ssrf.ts`):
 *    https, sin credenciales, sin nombres internos, TODAS las IP públicas; la conexión va a la
 *    IP validada (sin DNS rebinding), sin seguir redirecciones, con tope de bytes y de tiempo.
 *  - Cualquier otra cosa (otro tenant, `data:`, `file:`, rutas raras) → rechazada.
 */

export interface MediaScope {
  tenantId: string
  /**
   * Lecturas internas del servidor (RAG): permite lo NO público del
   * PROPIO tenant (documentos), salvo originales `source.*` y carpetas
   * internas. Por defecto no: lo que se entrega a un cliente o proveedor debe ser público.
   */
  allowPrivate?: boolean
  /**
   * multimedia de las conversaciones del PROPIO tenant (`<tenant>/whatsapp/…`: adjuntos del
   * CRM y archivos reenviados). Solo la piden los proveedores al ENVIAR lo que una persona eligió;
   * el bot no (su envío se filtra antes con `checkMediaUrl` sin este permiso).
   */
  allowConversationMedia?: boolean
}

export type MediaUrlCheck =
  | { ok: true; kind: 'storage'; key: string; url: string }
  | { ok: true; kind: 'external'; url: string }
  | { ok: false; reason: 'other_tenant' | 'denied' | 'private' | 'unsafe_url' | 'invalid' }

/** Clave del seed (fotos de ejemplo compartidas por todas las inmobiliarias). */
const SEED_PREFIX = 'seed/'
/** Nunca legibles: originales con EXIF/GPS y carpetas internas de subidas/procesamiento. */
const INTERNAL_KEY_RE = /(?:^|\/)(?:source\.[^/]*|\.tus|\.tmp)(?:\/|$)/i

/** ¿Se puede usar esta URL en nombre de `tenantId`? (sin E/S: no resuelve DNS). */
export function checkMediaUrl(
  storage: Pick<StorageService, 'keyFromUrl' | 'urlFor'>,
  scope: MediaScope,
  url: string,
  policy: TargetPolicy,
): MediaUrlCheck {
  const raw = url.trim()
  if (!raw) return { ok: false, reason: 'invalid' }
  const key = storage.keyFromUrl(raw)
  if (key) {
    if (!isSafeKey(key)) return { ok: false, reason: 'invalid' }
    const access = mediaAccessOf(key)
    const own = key.startsWith(`${scope.tenantId}/`)
    // URL canónica del almacenamiento propio (un host ajeno con `/media/…` no se conserva).
    const accepted = { ok: true, kind: 'storage', key, url: storage.urlFor(key) } as const
    if (access.kind === 'public') {
      return own || key.startsWith(SEED_PREFIX) ? accepted : { ok: false, reason: 'other_tenant' }
    }
    if (!own) return { ok: false, reason: 'other_tenant' }
    if (
      scope.allowConversationMedia &&
      key.startsWith(`${scope.tenantId}/whatsapp/`) &&
      !INTERNAL_KEY_RE.test(key)
    ) {
      return accepted
    }
    // Lo no público del propio tenant (documentos…) solo para lecturas
    // internas del servidor; nunca originales con EXIF (`source.*`) ni carpetas internas.
    if (!scope.allowPrivate) {
      return { ok: false, reason: access.kind === 'private' ? 'private' : 'denied' }
    }
    if (INTERNAL_KEY_RE.test(key)) return { ok: false, reason: 'denied' }
    return accepted
  }
  if (!/^https?:\/\//i.test(raw)) return { ok: false, reason: 'invalid' }
  try {
    return { ok: true, kind: 'external', url: assertWebhookUrlShape(raw, policy).toString() }
  } catch {
    return { ok: false, reason: 'unsafe_url' }
  }
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void

/** `lookup` que siempre devuelve las direcciones ya validadas (sin volver a preguntar al DNS). */
export function pinnedLookup(addresses: ResolvedAddress[]) {
  return (_host: string, options: LookupOptions, cb: LookupCallback) => {
    const first = addresses[0]
    if (!first) {
      cb(Object.assign(new Error('sin direcciones'), { code: 'ENOTFOUND' }), '')
      return
    }
    if (options.all) cb(null, addresses)
    else cb(null, first.address, first.family)
  }
}

export interface SafeDownloadOptions {
  policy: TargetPolicy
  maxBytes: number
  timeoutMs: number
}

/**
 * GET de una URL externa con la protección SSRF de los webhooks salientes: valida forma y DNS,
 * conecta a la IP validada, NO sigue redirecciones (30x = fallo) y corta al pasar `maxBytes`
 * (sin cargarlo todo antes de medir). Devuelve null ante cualquier fallo.
 */
export async function safeDownload(
  rawUrl: string,
  opts: SafeDownloadOptions,
): Promise<{ data: Uint8Array; mimeType: string } | null> {
  let url: URL
  let addresses: ResolvedAddress[]
  try {
    url = assertWebhookUrlShape(rawUrl, opts.policy)
    addresses = await resolveSafeTarget(url.hostname, opts.policy)
  } catch {
    return null
  }
  const client = url.protocol === 'https:' ? https : http
  return new Promise((resolve) => {
    let settled = false
    const finish = (v: { data: Uint8Array; mimeType: string } | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(v)
    }
    const req = client.request(
      url,
      { method: 'GET', lookup: pinnedLookup(addresses), agent: false },
      (res) => {
        const status = res.statusCode ?? 0
        if (status < 200 || status >= 300) {
          res.destroy()
          finish(null)
          return
        }
        const declared = Number(res.headers['content-length'] ?? 0)
        if (declared > opts.maxBytes) {
          res.destroy()
          finish(null)
          return
        }
        const chunks: Buffer[] = []
        let read = 0
        res.on('data', (chunk: Buffer) => {
          read += chunk.length
          if (read > opts.maxBytes) {
            res.destroy()
            finish(null)
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          const mimeType =
            String(res.headers['content-type'] ?? 'application/octet-stream')
              .split(';')[0]
              ?.trim() || 'application/octet-stream'
          finish({ data: new Uint8Array(Buffer.concat(chunks)), mimeType })
        })
        res.on('error', () => finish(null))
      },
    )
    const timer = setTimeout(() => req.destroy(new Error('timeout')), opts.timeoutMs)
    req.on('error', () => finish(null))
    req.end()
  })
}

/** Lee una clave del almacenamiento (local o S3) con tope de tamaño. */
export async function readStorageKey(
  storage: Pick<StorageService, 'stat' | 'toLocalFile'>,
  key: string,
  maxBytes: number,
): Promise<{ data: Uint8Array; mimeType: string } | null> {
  const st = await storage.stat(key)
  if (!st || st.size > maxBytes) return null
  const local = await storage.toLocalFile(key)
  try {
    return { data: new Uint8Array(await readFile(local.path)), mimeType: st.contentType }
  } finally {
    await local.cleanup()
  }
}
