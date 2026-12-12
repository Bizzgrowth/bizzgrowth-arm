import { isIP } from 'node:net'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context'

/**
 * Deja la IP del cliente en `c.var.clientIp` (límites por IP, bloqueo del login, auditoría y
 * consentimiento). SEC-04.
 *
 * Cadena en producción: Internet → Traefik → Caddy (`web`) → API. Caddy confía SOLO en el proxy
 * de borde (`trusted_proxies` del Caddyfile), calcula la IP real (`{client_ip}`) y la reenvía a
 * la API como ÚNICO valor de `X-Forwarded-For` (`header_up`). Con `trustProxy` (la API nunca se
 * publica: siempre va detrás de Caddy o de Vite) se toma el ÚLTIMO salto de esa cabecera, el que
 * escribió nuestro proxy; los anteriores los puede inventar el cliente. Sin proxy de confianza o
 * sin cabecera válida: la IP del socket.
 *
 * Sin respaldo a `X-Real-IP`: la manda el propio cliente (Caddy no la fija), así que cualquiera
 * podía elegir "su" IP cuando faltaba `X-Forwarded-For`.
 */
export function clientIp(trustProxy: boolean): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let ip: string | undefined
    if (trustProxy) ip = lastForwardedHop(c.req.header('x-forwarded-for'))
    if (!ip) {
      try {
        ip = getConnInfo(c).remote.address
      } catch {
        ip = undefined // app.request() en pruebas: no hay socket.
      }
    }
    c.set('clientIp', normalizeIp(ip) || 'unknown')
    await next()
  }
}

/** Último salto de `X-Forwarded-For` si es una IP válida (si no, se ignora la cabecera). */
export function lastForwardedHop(header: string | undefined): string | undefined {
  const last = header?.split(',').at(-1)?.trim()
  if (!last) return undefined
  const ip = normalizeIp(last)
  return ip && isIP(ip) ? ip : undefined
}

function normalizeIp(ip: string | undefined): string | undefined {
  return ip?.replace(/^\[|\]$/g, '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')
}
