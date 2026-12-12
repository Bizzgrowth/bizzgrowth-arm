import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { type Context, Hono } from 'hono'
import type { AppDeps, AppEnv } from '../context'
import type { ByteRange } from '../integrations/storage'
import { errors } from '../lib/errors'
import {
  actorCanReadPrivate,
  type MediaAccess,
  type MediaSigner,
  mediaAccessOf,
} from '../lib/media-access'
import { requireAuth } from '../middleware/auth'

/**
 * Interpreta `Range: bytes=…` (un solo rango; los navegadores piden uno para video).
 *   `bytes=a-b` · `bytes=a-` · `bytes=-n` (últimos n). Devuelve `'unsatisfiable'` si no hay
 *   bytes que servir (→ 416) y null si la cabecera no es un rango de bytes válido (→ 200 completo).
 */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | 'unsatisfiable' | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return null
  const [, a = '', b = ''] = m
  if (a === '' && b === '') return null
  if (size === 0) return 'unsatisfiable'
  if (a === '') {
    const n = Number(b)
    if (n === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(a)
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1)
  if (start >= size || end < start) return 'unsatisfiable'
  return { start, end }
}

/** ETag fuerte: las claves llevan uuid y el contenido no cambia (tamaño + fecha bastan). */
const etagOf = (size: number, mtime: Date) =>
  `"${size.toString(16)}-${mtime.getTime().toString(16)}"`

const matchesEtag = (header: string | undefined, etag: string) =>
  !!header &&
  header.split(',').some((t) => {
    const v = t.trim()
    return v === '*' || v === etag || v === `W/${etag}`
  })

/**
 * `GET|HEAD /media/*` — archivos del driver de almacenamiento local (fotos, videos, logos…).
 * Soporta `Range` (206 Partial Content) para que el video se pueda adelantar sin descargarlo
 * entero, `ETag`/`Last-Modified` con 304 y `If-Range`. Claves con uuid (inmutables) → caché
 * larga. Sin listado de directorios ni path traversal (lo valida el driver). SVG con CSP
 * restrictiva (sin scripts).
 *
 * Acceso por LISTA BLANCA (`lib/media-access.ts`, la misma que usa Caddy para servir directo lo
 * público): lo público se sirve a cualquiera; lo privado (documentos, adjuntos de escalaciones,
 * multimedia de WhatsApp, originales de logo/avatar) solo con sesión del MISMO tenant y permiso
 * de lectura, o con una URL firmada vigente (`?exp=&sig=`); originales de multimedia, carpetas
 * internas y cualquier ruta no reconocida, nunca. Todo rechazo → 404 genérico (no revela si el
 * archivo existe).
 */
type SessionDeps = Parameters<typeof requireAuth>[0]

async function sessionCanRead(
  deps: SessionDeps | undefined,
  c: Context<AppEnv>,
  key: string,
  access: Extract<MediaAccess, { kind: 'private' }>,
): Promise<boolean> {
  if (!deps) return false
  try {
    await requireAuth(deps)(c, async () => {})
  } catch {
    return false
  }
  const auth = c.var.auth
  return actorCanReadPrivate(
    { tenantId: auth.tenant.id, userId: auth.userId, role: auth.role },
    key,
    access,
  )
}

export function mediaRoutes(
  deps: Pick<AppDeps, 'storage'>,
  opts: { session?: SessionDeps; signer?: MediaSigner } = {},
) {
  const r = new Hono<AppEnv>()
  r.on(['GET', 'HEAD'], '/*', async (c) => {
    let key: string
    try {
      key = decodeURIComponent(c.req.path.replace(/^\/media\//, ''))
    } catch {
      throw errors.notFound('Archivo')
    }
    const access = mediaAccessOf(key)
    if (access.kind === 'denied') throw errors.notFound('Archivo')
    if (access.kind === 'private') {
      const signed = opts.signer?.verify(key, c.req.query('exp'), c.req.query('sig')) ?? false
      if (!signed && !(await sessionCanRead(opts.session, c, key, access))) {
        throw errors.notFound('Archivo')
      }
    }
    const isPrivate = access.kind === 'private'
    const info = await deps.storage.stat(key)
    if (!info || deps.storage.driver !== 'local') throw errors.notFound('Archivo')

    const etag = etagOf(info.size, info.mtime)
    c.header('Content-Type', info.contentType)
    c.header('Accept-Ranges', 'bytes')
    c.header('ETag', etag)
    c.header('Last-Modified', info.mtime.toUTCString())
    c.header(
      'Cache-Control',
      isPrivate ? 'private, no-store' : 'public, max-age=31536000, immutable',
    )
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Cross-Origin-Resource-Policy', isPrivate ? 'same-origin' : 'cross-origin')
    if (info.contentType.startsWith('image/svg')) {
      c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    }

    if (matchesEtag(c.req.header('If-None-Match'), etag)) return c.body(null, 304)

    // If-Range: solo se respeta el rango si el archivo sigue siendo el mismo.
    const ifRange = c.req.header('If-Range')
    const rangeAllowed = !ifRange || ifRange === etag || ifRange === info.mtime.toUTCString()
    const range = rangeAllowed ? parseRange(c.req.header('Range'), info.size) : null
    if (range === 'unsatisfiable') {
      c.header('Content-Range', `bytes */${info.size}`)
      return c.body(null, 416)
    }

    const status = range ? 206 : 200
    const length = range ? range.end - range.start + 1 : info.size
    c.header('Content-Length', String(length))
    if (range) c.header('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`)
    if (c.req.method === 'HEAD') return c.body(null, status)

    const file = await deps.storage.get(key, range ?? undefined)
    if (!file) throw errors.notFound('Archivo')
    const body = Readable.toWeb(file.stream) as WebReadableStream<Uint8Array>
    return c.body(body as unknown as ReadableStream<Uint8Array>, status)
  })
  return r
}
