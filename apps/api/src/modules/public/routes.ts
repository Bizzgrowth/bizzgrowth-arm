import {
  ok,
  PORTAL_PAGE_SIZE,
  PUBLIC_SHELL_FILES,
  PUBLIC_SHELL_SLUG,
  type PublicPageData,
  partnerRequestInputSchema,
  portalPropertyQuerySchema,
  publicPropertyQuerySchema,
  uuidSchema,
} from '@inmobiliaria/contracts'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { AppError } from '../../lib/errors'
import { ipBucket } from '../../lib/ip-bucket'
import type { Logger } from '../../lib/logger'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import { PARTNER_LIMITS, PUBLIC_FORM_BODY_BYTES } from './abuse'
import { createPartnerRequest } from './partner-requests'
import { listPortal, portalHighlights, portalMap, publishingCatalogCount } from './portal'
import { cachedPublicJson, cacheKey } from './response-cache'
import { injectMeta, notFoundMeta, type SeoMeta } from './seo'
import { propertyMeta, tenantMeta } from './seo-meta'
import * as service from './service'
import { collageOf, coverOf, fillShell, type ShellFill } from './shell'
import { publicSimilarRoutes } from './similar'
import { isAutomatedUserAgent, isTeamVisitor } from './view-filter'

const slugParam = z.object({ slug: z.string().trim().toLowerCase().min(1).max(63) })
const propertyParam = slugParam.extend({ id: uuidSchema })
const portalHighlightsQuery = portalPropertyQuerySchema.pick({ tenant: true })

/** SEC-49: formulario público sin sesión con cuerpo acotado (no el 1 MB del panel). */
const publicFormLimit = bodyLimit(PUBLIC_FORM_BODY_BYTES)
/**
 * Caché de las respuestas públicas: corta para que lo que deja de estar activo (vendido,
 * arrendado, inactivo) desaparezca en ≤ 60 s en navegadores y cachés intermedias.
 * 30 s + 20 s de `stale-while-revalidate` + los 10 s de la micro-caché del servidor
 * (PUBLIC_RESPONSE_CACHE_SECONDS, response-cache.ts) = 60 s como máximo.
 */
export const PUBLIC_CACHE = 'public, max-age=30, stale-while-revalidate=20'

/**
 * `/public/catalog/*` — catálogo público sin sesión (rol app_public, solo columnas públicas).
 * Rate limit global por IP + uno propio para el contador de vistas. sin formularios de
 * contacto (el «Me interesa», «Solicitar visita» y «Déjanos tus datos» se retiraron: el cliente
 * escribe por WhatsApp o llama desde la ficha).
 */
export function publicCatalogRoutes(
  deps: service.PublicDeps & Pick<AppDeps, 'auth' | 'rateLimiter' | 'data' | 'env' | 'logger'>,
) {
  const r = new Hono<AppEnv>()
  const ttl = deps.env.PUBLIC_RESPONSE_CACHE_SECONDS
  r.get('/:slug', validate('param', slugParam), async (c) => {
    const { slug } = c.req.valid('param')
    return cachedPublicJson(c, cacheKey(`catalog:${slug}`), ttl, PUBLIC_CACHE, async () =>
      service.toPublicTenant(await service.getTenant(deps, slug)),
    )
  })

  r.get(
    '/:slug/properties',
    validate('param', slugParam),
    validate('query', publicPropertyQuerySchema),
    async (c) => {
      const { slug } = c.req.valid('param')
      const q = c.req.valid('query')
      const key = cacheKey(`catalog:${slug}:properties`, q)
      return cachedPublicJson(c, key, ttl, PUBLIC_CACHE, () =>
        service.listProperties(deps, slug, q),
      )
    },
  )

  r.get('/:slug/properties/:id', validate('param', propertyParam), async (c) => {
    const { slug, id } = c.req.valid('param')
    const key = cacheKey(`catalog:${slug}:property:${id}`)
    return cachedPublicJson(c, key, ttl, PUBLIC_CACHE, async () => {
      const { property } = await service.getProperty(deps, slug, id)
      return property
    })
  })
  r.route('/', publicSimilarRoutes(deps, PUBLIC_CACHE))

  r.post(
    '/:slug/properties/:id/view',
    deps.rateLimiter.middleware(
      'public-view',
      deps.env.PUBLIC_VIEW_LIMIT_PER_MINUTE,
      (c) => ipBucket(c.var.clientIp),
      60,
    ),
    validate('param', propertyParam),
    async (c) => {
      const { slug, id } = c.req.valid('param')
      // bots/rastreadores y el equipo con sesión del panel no son visitas (204 igual).
      if (isAutomatedUserAgent(c.req.header('user-agent'))) return c.body(null, 204)
      if (await isTeamVisitor(deps, c, slug)) return c.body(null, 204)
      // La misma IP solo suma una vista por propiedad en la ventana (recargas no inflan P-1).
      if (deps.rateLimiter.options.enabled) {
        const once = await deps.rateLimiter.store.take(
          `public-view-once:${ipBucket(c.var.clientIp)}:${id}`,
          1,
          deps.env.PUBLIC_VIEW_DEDUP_SECONDS,
        )
        if (!once.allowed) return c.body(null, 204)
      }
      await service.registerView(deps, slug, id)
      return c.body(null, 204)
    },
  )

  return r
}

/** `/public/portal/*` — portal multi-inmobiliaria: mismo rol y vistas públicas. */
export function publicPortalRoutes(
  deps: service.PublicDeps & Pick<AppDeps, 'rateLimiter' | 'env' | 'email' | 'logger'>,
) {
  const r = new Hono<AppEnv>()
  const limit = (
    name: string,
    { capacity, windowSeconds }: { capacity: number; windowSeconds: number },
    keyOf: (c: Context<AppEnv>) => string | null,
  ) => deps.rateLimiter.middleware(name, capacity, keyOf, windowSeconds)
  // "Publica con nosotros": solicitud de una inmobiliaria (NO crea cuenta). Respuesta idéntica.
  r.post(
    '/partner-requests',
    publicFormLimit,
    limit('public-partner-request', PARTNER_LIMITS.ipHourly, (c) => ipBucket(c.var.clientIp)),
    limit('public-partner-request-day', PARTNER_LIMITS.ipDaily, (c) => ipBucket(c.var.clientIp)),
    limit('public-partner-request-all', PARTNER_LIMITS.globalHourly, () => 'all'),
    validate('json', partnerRequestInputSchema),
    async (c) => {
      await createPartnerRequest(deps, c.req.valid('json'), {
        ip: c.var.clientIp ?? null,
        userAgent: c.req.header('user-agent') ?? null,
      })
      c.header('Cache-Control', 'no-store')
      return c.json(ok({ received: true as const }), 202)
    },
  )
  const ttl = deps.env.PUBLIC_RESPONSE_CACHE_SECONDS
  r.get('/properties', validate('query', portalPropertyQuerySchema), async (c) => {
    const q = c.req.valid('query')
    const key = cacheKey('portal:properties', q)
    return cachedPublicJson(c, key, ttl, PUBLIC_CACHE, () => listPortal(deps, q))
  })
  r.get('/highlights', validate('query', portalHighlightsQuery), async (c) => {
    const { tenant } = c.req.valid('query')
    const key = cacheKey('portal:highlights', { tenant })
    return cachedPublicJson(c, key, ttl, PUBLIC_CACHE, () => portalHighlights(deps, tenant))
  })
  r.get('/map', validate('query', portalPropertyQuerySchema), async (c) => {
    const q = c.req.valid('query')
    const key = cacheKey('portal:map', q)
    return cachedPublicJson(c, key, ttl, PUBLIC_CACHE, () => portalMap(deps, q))
  })
  return r
}

/**
 * Documento de la web (`index.html` o un esqueleto) en memoria por 60 s (una sola descarga
 * concurrente). Si no se puede bajar se sirve la última copia.
 */
export function createIndexCache(url: string | undefined, log: Logger, ttlMs = 60_000) {
  let cached: { html: string; at: number } | null = null
  let failedAt = 0
  let inflight: Promise<string> | null = null
  return async function get(): Promise<string> {
    if (cached && Date.now() - cached.at < ttlMs) return cached.html
    // Sin copia y con un fallo reciente (p. ej. web anterior sin el esqueleto): no se reintenta
    // en cada petición, se usa el respaldo durante la misma ventana.
    if (!cached && failedAt && Date.now() - failedAt < ttlMs) {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'La web no está disponible')
    }
    if (!url)
      throw new AppError(503, 'INTEGRATION_NOT_CONFIGURED', 'WEB_INTERNAL_URL no está configurada')
    if (!inflight) {
      inflight = (async () => {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
          const html = await res.text()
          if (!res.ok || !/<\/head>/i.test(html)) throw new Error(`HTTP ${res.status}`)
          cached = { html, at: Date.now() }
          return html
        } catch (err) {
          log.warn({ err, url }, 'seo: no se pudo descargar el documento de la web')
          failedAt = Date.now()
          // Si había una copia (vencida), se sigue sirviendo.
          if (cached) return cached.html
          throw new AppError(503, 'SERVICE_UNAVAILABLE', 'La web no está disponible')
        } finally {
          inflight = null
        }
      })()
    }
    return inflight
  }
}

/**
 * `GET /seo/p/*` — Caddy envía aquí los documentos `/p/*` del catálogo público. Devuelve el
 * `index.html` de la SPA con título, description, canonical, Open Graph/Twitter y JSON-LD
 * (Organization / RealEstateListing). Catálogo o inmueble inexistente → misma SPA con 404 y
 * `noindex` (la SPA muestra su propia página de "no encontrado").
 */
/** URL de un archivo junto a `index.html` en la web (`WEB_INTERNAL_URL`). */
export function siblingUrl(indexUrl: string | undefined, file: string): string | undefined {
  if (!indexUrl) return undefined
  try {
    return new URL(file, indexUrl).toString()
  } catch {
    return undefined
  }
}

export function seoRoutes(deps: service.PublicDeps & Pick<AppDeps, 'env' | 'logger'>) {
  const r = new Hono<AppEnv>()
  const log = deps.logger.child({ module: 'seo' })
  const index = createIndexCache(deps.env.WEB_INTERNAL_URL, log)
  // Esqueletos de la entrada pública (sin el router del panel). Si la web es anterior y no
  // los tiene, Caddy responde su index.html y todo sigue como antes (la SPA pide los datos).
  const shells = {
    catalog: createIndexCache(
      siblingUrl(deps.env.WEB_INTERNAL_URL, PUBLIC_SHELL_FILES.catalog),
      log,
    ),
    property: createIndexCache(
      siblingUrl(deps.env.WEB_INTERNAL_URL, PUBLIC_SHELL_FILES.property),
      log,
    ),
  }
  const appUrl = deps.env.PUBLIC_APP_URL

  const documentFor = async (kind: keyof typeof shells) => {
    try {
      return await shells[kind]()
    } catch {
      return index()
    }
  }

  const render = async (
    path: string,
    kind: keyof typeof shells,
    slug: string,
    build: () => Promise<{ meta: SeoMeta; fill?: ShellFill }>,
  ) => {
    let meta: SeoMeta
    let fill: ShellFill | undefined
    let status: 200 | 404 = 200
    try {
      ;({ meta, fill } = await build())
    } catch (err) {
      if (!(err instanceof AppError) || err.status !== 404) throw err
      meta = notFoundMeta(appUrl, path)
      status = 404
    }
    const doc = injectMeta(await documentFor(kind), meta)
    // Sin datos (404): solo el slug real en los enlaces; la web muestra su "no encontrado".
    const html = fill
      ? fillShell(doc, fill)
      : doc.replaceAll(`/p/${PUBLIC_SHELL_SLUG}`, `/p/${encodeURIComponent(slug)}`)
    return { html, status }
  }

  const respond = (c: Context<AppEnv>, out: { html: string; status: 200 | 404 }) => {
    c.header('Cache-Control', 'no-cache')
    c.header('Content-Type', 'text/html; charset=utf-8')
    return c.body(out.html, out.status)
  }

  r.get('/p/:slug/propiedades/:id', async (c) => {
    const slug = c.req.param('slug').toLowerCase()
    const id = c.req.param('id')
    const out = await render(c.req.path.replace(/^\/seo/, ''), 'property', slug, async () => {
      if (!uuidSchema.safeParse(id).success)
        throw new AppError(404, 'NOT_FOUND', 'Propiedad no encontrada')
      const { tenant, property, postedAt } = await service.getProperty(deps, slug, id)
      const publicTenant = service.toPublicTenant(tenant)
      return {
        meta: propertyMeta(tenant, property, appUrl, postedAt),
        fill: {
          slug,
          tenant: publicTenant,
          data: { tenant: publicTenant, property } satisfies PublicPageData,
          cover: coverOf(property),
        },
      }
    })
    return respond(c, out)
  })

  const tenantPage = async (c: Context<AppEnv>) => {
    const slug = (c.req.param('slug') ?? '').toLowerCase()
    const out = await render(c.req.path.replace(/^\/seo/, ''), 'catalog', slug, async () => {
      const tenant = await service.getTenant(deps, slug)
      const publicTenant = service.toPublicTenant(tenant)
      // Lo que pide la primera pantalla del catálogo (mismas consultas que la web).
      const [featured, listing, catalogs] = await Promise.all([
        service.listProperties(
          deps,
          slug,
          publicPropertyQuerySchema.parse({ sort: 'recent', page: 1, pageSize: 12 }),
        ),
        listPortal(
          deps,
          portalPropertyQuerySchema.parse({ tenant: slug, pageSize: PORTAL_PAGE_SIZE }),
        ),
        publishingCatalogCount(deps),
      ])
      const meta = tenantMeta(tenant, appUrl, featured)
      return {
        // con una sola inmobiliaria publicando, su catálogo repite el portal: el canonical
        // es el portal (`/`) y no se indexa como página aparte.
        meta: catalogs <= 1 ? { ...meta, canonical: `${appUrl.replace(/\/$/, '')}/` } : meta,
        fill: {
          slug,
          tenant: publicTenant,
          data: { tenant: publicTenant, featured, listing } satisfies PublicPageData,
          collage: collageOf(featured.items[0]),
        },
      }
    })
    return respond(c, out)
  }
  r.get('/p/:slug', tenantPage)
  r.get('/p/:slug/*', tenantPage)

  return r
}
