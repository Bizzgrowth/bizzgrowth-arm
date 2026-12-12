import {
  geoAreaQuerySchema,
  geoNearbyQuerySchema,
  geoReverseQuerySchema,
  geoSearchQuerySchema,
  NEARBY_RADIUS_DEFAULT,
  ok,
  type Property,
  publicCoordinates,
  publicNearbyParamSchema,
  publicNearbyQuerySchema,
} from '@inmobiliaria/contracts'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { AppError } from '../../lib/errors'
import { validate } from '../../middleware/validate'
import { getProperty, type PublicDeps } from '../public/service'
import { readPublicSettings } from '../settings/mappers'
import * as tenantRepo from '../settings/repo'
import { geoServiceFor } from './service'

type GeoDeps = Pick<AppDeps, 'env' | 'data' | 'logger' | 'rateLimiter'>

/**
 * `/v1/geo/*` — geocodificación y lugares cercanos para usuarios del tenant (cualquier rol:
 * son lecturas). Rate limit propio por tenant (GEO_RATE_LIMIT_PER_MINUTE) además del general.
 * El navegador nunca habla con los proveedores: así se respetan sus políticas (User-Agent,
 * ≤ 1 req/s, caché) y no se exponen claves ni la IP del usuario.
 */
export function geoRoutes(deps: GeoDeps) {
  const r = new Hono<AppEnv>()
  const geo = geoServiceFor(deps)
  r.use(
    deps.rateLimiter.middleware(
      'geo',
      deps.env.GEO_RATE_LIMIT_PER_MINUTE,
      (c) => c.var.auth.tenant.id,
      60,
    ),
  )

  r.get('/search', validate('query', geoSearchQuerySchema), async (c) => {
    const q = c.req.valid('query')
    const defaultCity = q.city?.trim() ? null : await tenantCity(c)
    c.header('Cache-Control', 'private, max-age=300')
    return c.json(ok(await geo.search(q, { defaultCity })))
  })

  // centro del municipio del formulario (o de la inmobiliaria) para abrir el mapa ahí.
  r.get('/area', validate('query', geoAreaQuerySchema), async (c) => {
    const q = c.req.valid('query')
    const defaultCity = q.city?.trim() ? null : await tenantCity(c)
    c.header('Cache-Control', 'private, max-age=3600')
    return c.json(ok(await geo.area(q, { defaultCity })))
  })

  r.get('/reverse', validate('query', geoReverseQuerySchema), async (c) => {
    c.header('Cache-Control', 'private, max-age=3600')
    return c.json(ok(await geo.reverse(c.req.valid('query'))))
  })

  r.get('/nearby', validate('query', geoNearbyQuerySchema), async (c) => {
    c.header('Cache-Control', 'private, max-age=3600')
    return c.json(ok(await geo.nearby(c.req.valid('query'))))
  })

  return r
}

/** Ciudad de la inmobiliaria (`public_settings.city`): municipio por defecto del buscador. */
async function tenantCity(c: Context<AppEnv>): Promise<string | null> {
  const row = await c.var.db.read((tx) => tenantRepo.findById(tx, c.var.auth.tenant.id))
  return row ? readPublicSettings(row.publicSettings).city : null
}

/** Consultas de lugares cercanos por IP y minuto en el catálogo público. */
const PUBLIC_NEARBY_PER_MINUTE = 20

/**
 * `GET /public/catalog/:slug/properties/:id/nearby` — lugares cercanos de una propiedad
 * PUBLICADA. Decisión: endpoint acotado bajo demanda en vez de precalcular al guardar:
 *   - no acepta coordenadas del cliente (no sirve como proxy abierto de Overpass);
 *   - usa las coordenadas PÚBLICAS (desplazadas si la ubicación es aproximada), así las
 *     distancias no permiten triangular la dirección real;
 *   - la caché en PostgreSQL (30 días por defecto) hace que solo la primera visita consulte
 *     al proveedor, sin jobs ni columnas nuevas que se queden desactualizadas.
 */
export function publicGeoRoutes(deps: GeoDeps & PublicDeps) {
  const r = new Hono<AppEnv>()
  const geo = geoServiceFor(deps)

  r.get(
    '/:slug/properties/:id/nearby',
    deps.rateLimiter.middleware(
      'public-nearby',
      PUBLIC_NEARBY_PER_MINUTE,
      (c) => c.var.clientIp,
      60,
    ),
    validate('param', publicNearbyParamSchema),
    validate('query', publicNearbyQuerySchema),
    async (c) => {
      const { slug, id } = c.req.valid('param')
      const { property } = await getProperty(deps, slug, id)
      if (property.latitude === null || property.longitude === null) {
        throw new AppError(404, 'NOT_FOUND', 'La propiedad no tiene ubicación')
      }
      const result = await geo.nearby({
        lat: property.latitude,
        lng: property.longitude,
        radius: c.req.valid('query').radius,
      })
      c.header('Cache-Control', result.available ? 'public, max-age=3600' : 'no-store')
      return c.json(ok(result))
    },
  )

  return r
}

/**
 * Precalienta la caché de lugares cercanos al crear/editar una propiedad con coordenadas
 * (punto del equipo y punto público). Overpass puede tardar decenas de segundos: así la ficha
 * casi siempre los muestra al instante. Va en segundo plano y nunca afecta la respuesta.
 * Se monta como middleware delante de `/v1/properties` (sin tocar ese módulo).
 */
export function prewarmNearbyOnSave(deps: GeoDeps): MiddlewareHandler<AppEnv> {
  const geo = geoServiceFor(deps)
  return async (c, next) => {
    await next()
    if (c.req.method !== 'POST' && c.req.method !== 'PATCH') return
    if (c.res.status >= 300 || !deps.env.GEO_ENABLED) return
    let p: Partial<Property> | undefined
    try {
      p = ((await c.res.clone().json()) as { data?: Partial<Property> }).data
    } catch {
      return
    }
    if (!p?.id || typeof p.latitude !== 'number' || typeof p.longitude !== 'number') return
    const points = [{ lat: p.latitude, lng: p.longitude }]
    const pub = publicCoordinates(
      p.latitude,
      p.longitude,
      p.locationPrecision ?? 'approximate',
      p.id,
    )
    if (pub.latitude !== null && pub.longitude !== null && pub.latitude !== p.latitude) {
      points.push({ lat: pub.latitude, lng: pub.longitude })
    }
    for (const pt of points) {
      void geo.nearby({ ...pt, radius: NEARBY_RADIUS_DEFAULT }).catch(() => {})
    }
  }
}
