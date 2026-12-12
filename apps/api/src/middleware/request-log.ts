import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context'
import type { Logger } from '../lib/logger'

export type { AppVariables } from '../context'

/**
 * Registra cada petición (método, ruta, estado, duración, tenant/usuario si hay sesión) con su
 * request-id y deja un logger hijo en `c.var.log`. Nunca registra cuerpos, query strings,
 * cookies ni cabeceras (sin secretos ni datos personales).
 */
export function requestLog(logger: Logger): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const log = logger.child({ requestId: c.get('requestId') })
    c.set('log', log)
    const start = performance.now()
    await next()
    const status = c.res.status
    const auth = c.var.auth
    const entry = {
      method: c.req.method,
      path: c.req.path,
      status,
      ms: Math.round(performance.now() - start),
      ...(auth ? { tenantId: auth.tenant.id, userId: auth.userId } : {}),
    }
    if (c.req.path === '/health' && status < 400) log.debug(entry, 'request')
    else if (status >= 500) log.error(entry, 'request')
    else if (status >= 400) log.warn(entry, 'request')
    else log.info(entry, 'request')
  }
}
