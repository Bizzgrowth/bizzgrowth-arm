import { createHash } from 'node:crypto'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context'

/**
 * Revalidación de los GET JSON: `ETag` débil (hash del cuerpo YA final: redactado y con
 * URLs firmadas) y `304 Not Modified` con `If-None-Match`. El navegador no vuelve a descargar un
 * listado que no cambió (en redes lentas, la mayor parte del tiempo de un refetch).
 *
 *  - `/v1/*` (respuestas por usuario): solo los módulos de operación de {@link REVALIDATE_V1};
 *    si el manejador no fijó política → `Cache-Control: private, no-cache` (nunca en cachés
 *    compartidas, siempre se revalida) y `Vary: Cookie, Authorization`. El ETag sale del cuerpo
 *    que recibe ESTE actor: dos usuarios no comparten respuesta (un 304 solo confirma la copia
 *    que el mismo navegador ya tenía). Lo sensible (API keys, facturación, auditoría,
 *    integraciones, monitor, canales, equipo y sus contactos…) sigue `no-store` (lo pone
 *    `security-headers`). Sin `Clear-Site-Data` al cerrar sesión (lento en Chrome): cada GET se
 *    revalida con el ETag del actor, así que otra sesión nunca recibe la copia de la anterior.
 *  - `/public/*` (catálogo público, no depende de la sesión): conserva la caché corta y
 *    compartible del manejador y suma el ETag.
 *  - Nunca: `/auth/*`, respuestas `no-store`, errores, SSE ni cuerpos que no sean JSON.
 */
export const REVALIDATE_V1 = [
  '/v1/properties',
  '/v1/owners',
  '/v1/leads',
  '/v1/conversations',
  '/v1/appointments',
  '/v1/escalations',
  '/v1/dashboard',
  '/v1/documents',
  '/v1/geo',
] as const

const inPrefix = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)

/** Política de caché que le corresponde a una ruta GET (null = no se toca). */
export function revalidationScope(path: string): 'private' | 'public' | null {
  if (path.startsWith('/public/')) return 'public'
  if (REVALIDATE_V1.some((p) => inPrefix(path, p))) return 'private'
  return null
}

const matches = (header: string | undefined, etag: string) =>
  !!header &&
  header.split(',').some((t) => {
    const v = t.trim()
    // Comparación débil (RFC 9110 §13.1.2): `W/"x"` equivale a `"x"`.
    return v === '*' || v === etag || v === etag.slice(2)
  })

export function httpCache(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next()
    if (c.req.method !== 'GET' || c.res.status !== 200) return
    const scope = revalidationScope(c.req.path)
    if (!scope) return
    if (!(c.res.headers.get('content-type') ?? '').includes('application/json')) return
    const current = c.res.headers.get('cache-control')
    if (current && /no-store/i.test(current)) return

    const body = await c.res.clone().arrayBuffer()
    const etag = `W/"${createHash('sha256').update(Buffer.from(body)).digest('base64url').slice(0, 27)}"`
    const headers = new Headers(c.res.headers)
    headers.set('ETag', etag)
    if (scope === 'private') {
      if (!current) headers.set('Cache-Control', 'private, no-cache')
      const vary = headers.get('Vary')
      headers.set('Vary', vary ? `${vary}, Cookie, Authorization` : 'Cookie, Authorization')
    }
    if (matches(c.req.header('If-None-Match'), etag)) {
      headers.delete('content-type')
      headers.delete('content-length')
      c.res = undefined
      c.res = new Response(null, { status: 304, headers })
      return
    }
    c.res = undefined
    c.res = new Response(body, { status: 200, headers })
  }
}
