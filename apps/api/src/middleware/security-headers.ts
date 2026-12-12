import { ROBOTS_NOINDEX } from '@inmobiliaria/contracts'
import type { Context, MiddlewareHandler } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import type { AppEnv } from '../context'

/**
 * Cabeceras de seguridad de la API (OWASP ASVS V3.4 / V13, ISO 27001 A.8.12 y A.8.26):
 *  - JSON y archivos: CSP `default-src 'none'` (una respuesta de la API nunca ejecuta nada),
 *    `frame-ancestors 'none'`, nosniff, X-Frame-Options DENY, Referrer-Policy no-referrer,
 *    COOP/CORP same-origin, HSTS, Permissions-Policy restrictiva.
 *  - `/seo/*` (documento HTML del catálogo público, robots.txt, sitemap.xml, llms.txt): sin CSP
 *    propia (la del documento la pone Caddy, igual que el resto de la SPA) y SÍ indexable.
 *  - `X-Robots-Tag: noindex, nofollow` en todo lo demás (API, archivos subidos, auth).
 *  - `Cache-Control: no-store` en `/auth/*` siempre y en `/v1/*` (respuestas autenticadas)
 *    cuando ni el manejador ni `http-cache` (revalidación con ETag) fijaron su propia política.
 *  - Sin `Clear-Site-Data` al cerrar sesión: en Chrome bloquea el cierre varios segundos (queja del
 *    usuario). Lo privado ya va `private, no-cache` y se revalida por actor (http-cache).
 */
const apiHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'none'"],
  },
  crossOriginResourcePolicy: 'same-origin',
  crossOriginOpenerPolicy: 'same-origin',
  referrerPolicy: 'no-referrer',
  xFrameOptions: 'DENY',
  strictTransportSecurity: 'max-age=63072000; includeSubDomains',
  permissionsPolicy: {
    camera: [],
    microphone: [],
    geolocation: [],
    payment: [],
    usb: [],
  },
})

const documentHeaders = secureHeaders({
  crossOriginResourcePolicy: 'same-origin',
  crossOriginOpenerPolicy: 'same-origin',
  referrerPolicy: 'strict-origin-when-cross-origin',
  xFrameOptions: 'DENY',
  strictTransportSecurity: 'max-age=63072000; includeSubDomains',
})

/** Fija una cabecera aunque la respuesta tenga cabeceras inmutables (se clona). */
function setHeader(c: Context<AppEnv>, name: string, value: string) {
  try {
    c.res.headers.set(name, value)
  } catch {
    c.res = new Response(c.res.body, c.res)
    c.res.headers.set(name, value)
  }
}

export function securityHeaders(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const path = c.req.path
    const seo = path.startsWith('/seo/')
    await (seo ? documentHeaders : apiHeaders)(c, next)
    if (!seo) setHeader(c, 'X-Robots-Tag', ROBOTS_NOINDEX)
    if (path.startsWith('/auth/') || path === '/auth') {
      setHeader(c, 'Cache-Control', 'no-store')
    } else if (path.startsWith('/v1/') && !c.res.headers.has('Cache-Control')) {
      setHeader(c, 'Cache-Control', 'no-store')
    }
  }
}
