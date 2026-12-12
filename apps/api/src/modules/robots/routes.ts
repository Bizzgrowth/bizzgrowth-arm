import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { landingPages } from '../public/seo-landing'
import { allItems, createCatalogCache } from './inventory'
import { renderLlms } from './llms'
import { baseUrl, renderRobots, renderSecurityTxt, renderSitemap } from './service'

/**
 * `GET /seo/robots.txt`, `/seo/sitemap.xml`, `/seo/llms.txt`, `/seo/security.txt` y
 * `/seo/indexnow/<clave>.txt`. Caddy (producción) y Vite (desarrollo) los sirven en la raíz del
 * sitio (`/robots.txt`, `/<clave>.txt`…). Caché de 30 s en memoria y `Cache-Control: public,
 * max-age=30` (lo vendido o inactivo sale del sitemap en ≤ 60 s).
 */
export function robotsRoutes(
  deps: Pick<AppDeps, 'dbs' | 'env' | 'logger' | 'storage'>,
  ttlMs = 30_000,
) {
  const r = new Hono<AppEnv>()
  const log = deps.logger.child({ module: 'robots' })
  const catalogs = createCatalogCache(
    deps,
    (err) => log.warn({ err }, 'robots: no se pudieron leer los catálogos públicos'),
    ttlMs,
  )
  const base = baseUrl(deps)
  const cache = 'public, max-age=30'

  r.get('/robots.txt', (c) => {
    c.header('Content-Type', 'text/plain; charset=utf-8')
    c.header('Cache-Control', cache)
    return c.body(renderRobots(base))
  })

  // (RFC 9116): Caddy lo sirve en /.well-known/security.txt. Sin contacto configurado, el
  // 404 genérico (no se publica un contacto de relleno).
  r.get('/security.txt', (c) => {
    const contact = deps.env.SECURITY_CONTACT
    if (!contact) return c.notFound()
    c.header('Content-Type', 'text/plain; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=3600')
    return c.body(renderSecurityTxt(base, contact))
  })

  // archivo de clave de IndexNow (`/<clave>.txt` en la raíz; Caddy solo enruta nombres de
  // 32 caracteres hexadecimales). Otra clave o sin clave configurada: el 404 genérico.
  r.get('/indexnow/:file', (c) => {
    const key = deps.env.INDEXNOW_KEY
    if (!key || c.req.param('file') !== `${key}.txt`) return c.notFound()
    c.header('Content-Type', 'text/plain; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=3600')
    return c.body(key)
  })

  r.get('/sitemap.xml', async (c) => {
    const data = await catalogs()
    const body = renderSitemap(base, data, landingPages(allItems(data)))
    c.header('Content-Type', 'application/xml; charset=utf-8')
    c.header('Cache-Control', cache)
    return c.body(body)
  })

  r.get('/llms.txt', async (c) => {
    const data = await catalogs()
    const items = allItems(data)
    const body = renderLlms(base, data, items, landingPages(items))
    c.header('Content-Type', 'text/markdown; charset=utf-8')
    c.header('Cache-Control', cache)
    return c.body(body)
  })

  return r
}
