import { isIP } from 'node:net'
import type { MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv } from '../context'
import { auditSystem } from '../lib/audit'

/*
 * Auditoría de ACCESOS DENEGADOS (detección de sondeos, ISO/IEC 27001 A.8.15/A.8.16).
 * Montado en /v1 después de `requireAuth` (hay actor y tenant): toda respuesta 403 o 404 de
 * un actor autenticado deja una fila `access.denied` en `audit_log` con el método, el patrón
 * de la ruta (sin ids ni cuerpo), el estado y la vía (sesión o API key). Nunca datos del
 * recurso ni del cuerpo de la petición.
 *  - Se escribe SIN esperar (fire-and-forget) para no alterar el tiempo de respuesta: un 404
 *    "no existe" y un 404 "no permitido" tardan lo mismo.
 *  - Se registra igual para "no existe" y "no permitido" (el log no distingue lo que la
 *    respuesta oculta; el patrón de la ruta sí lo permite al analista).
 *  - Antiinundación: como mucho una fila por actor + ruta + estado cada `windowMs`.
 */

const DEFAULT_WINDOW_MS = 60_000
const MAX_TRACKED = 10_000

export function deniedAccessAudit(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  opts: { windowMs?: number } = {},
): MiddlewareHandler<AppEnv> {
  const windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS
  const last = new Map<string, number>()
  return async (c, next) => {
    await next()
    const status = c.res.status
    if (status !== 403 && status !== 404) return
    const auth = c.var.auth
    if (!auth) return
    const pattern = c.get('routePattern') ?? `${c.req.path.slice(0, 120)} (sin ruta)`
    const route = `${c.req.method} ${pattern}`
    const actor = auth.apiKey ? `key:${auth.apiKey.id}` : `user:${auth.userId}`
    const key = `${auth.tenant.id}|${actor}|${route}|${status}`
    const now = Date.now()
    const prev = last.get(key)
    if (prev !== undefined && now - prev < windowMs) return
    if (last.size >= MAX_TRACKED) last.clear()
    last.set(key, now)
    const ip = c.var.clientIp
    void deps.data
      .withSystem((tx) =>
        auditSystem(tx, {
          tenantId: auth.tenant.id,
          actorUserId: auth.userId,
          actorType: auth.apiKey ? 'api_key' : 'user',
          action: 'access.denied',
          entity: 'route',
          entityId: route,
          diff: {
            status,
            role: auth.role,
            ...(auth.apiKey ? { viaApiKey: { id: auth.apiKey.id, name: auth.apiKey.name } } : {}),
          },
          ip: ip && isIP(ip) ? ip : null,
        }),
      )
      .catch((err: unknown) => deps.logger.warn({ err }, 'no se pudo auditar el acceso denegado'))
  }
}
