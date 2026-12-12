import { ok, type PortalSavedResult, portalSavedQuerySchema } from '@inmobiliaria/contracts'
import { and, inArray, type SQL } from 'drizzle-orm'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { publicCatalogProperties as pcp } from '../../db/schema'
import { validate } from '../../middleware/validate'
import { portalScope, withTenants } from './portal'
import { PUBLIC_CACHE } from './routes'
import { type PublicDeps, publishablePropertyFilter, toListItems } from './service'

/*
 * "Guardados" del portal: la lista vive SOLO en el navegador; aquí únicamente se confirma
 * cuáles de esos ids siguen publicados. Mismo rol (`app_public`, solo lectura), misma vista
 * (`public_catalog_properties`: activas y aprobadas por moderación), mismo filtro de publicables
 * y mismo alcance (inmobiliarias con el catálogo publicado) que el listado del portal, y el mismo
 * mapeo de tarjeta (precio nulo si la inmobiliaria lo oculta, SEC-11). Un id que no cumple (o que
 * no es de una propiedad) simplemente no viene: la respuesta no distingue por qué (sin oráculo).
 */

/** Las propiedades publicadas de entre `ids` (sin orden: la web ordena por fecha de guardado). */
export async function savedPortal(
  deps: PublicDeps,
  ids: readonly string[],
): Promise<PortalSavedResult> {
  const unique = [...new Set(ids.map((id) => id.toLowerCase()))]
  if (unique.length === 0) return { items: [] }
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const scope = await portalScope(tx, undefined)
    const rows = await tx
      .select()
      .from(pcp)
      .where(and(scope, publishablePropertyFilter, inArray(pcp.id, unique)) as SQL)
    return { items: await withTenants(tx, await toListItems(tx, deps, rows)) }
  })
}

/**
 * `GET /public/portal/saved?ids=<uuid>,<uuid>` (máx. 100). Sin sesión; lo cubre la política
 * `/public/` y el límite global por IP (como el listado del portal: es una consulta por clave
 * primaria más barata que una página del listado). Misma caché corta que el listado.
 */
export function publicSavedRoutes(deps: PublicDeps) {
  const r = new Hono<AppEnv>()
  r.get('/saved', validate('query', portalSavedQuerySchema), async (c) => {
    const data = await savedPortal(deps, c.req.valid('query').ids)
    c.header('Cache-Control', PUBLIC_CACHE)
    return c.json(ok(data))
  })
  return r
}
