import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context'
import { errors } from '../lib/errors'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * CSRF de `/v1/*` con cookie de sesión (revisión 6.2, SEC-01): toda escritura desde un
 * navegador debe venir del origen de la app (`PUBLIC_APP_URL`) o de uno permitido
 * (`BETTER_AUTH_TRUSTED_ORIGINS`). `SameSite=Lax` no basta: un sitio del MISMO sitio
 * registrable (otro subdominio; con `un dominio de DNS comodín`, cualquiera en Internet) envía la cookie, y
 * un formulario `multipart/form-data` o `text/plain` no necesita preflight de CORS.
 *  - Con `Origin` que no es de confianza → 403 genérico.
 *  - Sin `Origin` pero con `Sec-Fetch-Site` distinto de `same-origin`/`none` → 403.
 *  - Sin ninguna de las dos (clientes que no son navegadores) → pasa.
 *  - `Authorization: Bearer` (API keys): el navegador no la añade solo → no aplica.
 */
export function csrfOrigin(trustedOrigins: readonly string[]): MiddlewareHandler<AppEnv> {
  const trusted = new Set(trustedOrigins.map((o) => o.replace(/\/+$/, '')))
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method) || c.req.header('authorization')) return next()
    const origin = c.req.header('origin')
    if (origin) {
      if (!trusted.has(origin)) throw errors.forbidden()
      return next()
    }
    const site = c.req.header('sec-fetch-site')
    if (site && site !== 'same-origin' && site !== 'none') throw errors.forbidden()
    return next()
  }
}
