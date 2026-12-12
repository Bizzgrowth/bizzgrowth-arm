import {
  activeRouteSchema,
  confirmDeleteSchema,
  idParamSchema,
  metaDiscoverSchema,
  metaEmbeddedSignupSchema,
  metaNumberConnectSchema,
  numberCreateSchema,
  numberListQuerySchema,
  numberQrConnectSchema,
  numberRouteParamSchema,
  numberUpdateSchema,
  ok,
} from '@inmobiliaria/contracts'
import type { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../../context'
import { scopeOf } from '../../../lib/scope'
import { validate } from '../../../middleware/validate'
import { deleteNumber, deleteRoute, unlinkRoute } from './lifecycle'
import { connectMeta, discoverMeta, embeddedSignup } from './meta'
import {
  connectQr,
  createQrNumber,
  getNumber,
  listNumbers,
  overview,
  routeStatus,
  setActiveRoute,
  updateNumber,
} from './service'
import { routeTemplates, syncRouteTemplates } from './templates'

/**
 * `/v1/whatsapp/numbers/*`, `/v1/whatsapp/meta/*` y `/v1/whatsapp/overview` — bandejas ( * contrato packages/contracts/src/whatsapp-numbers.ts). Lectura `whatsapp:read` (todos los roles,
 * sin datos técnicos: FIELD_POLICY); conectar, desvincular, borrar y elegir vía
 * `whatsapp:manage` (admin). Un id de otra inmobiliaria responde el mismo 404 que uno inexistente.
 */
export function mountNumberRoutes(r: Hono<AppEnv>, deps: AppDeps) {
  const id = validate('param', idParamSchema)
  const route = validate('param', numberRouteParamSchema)

  r.get('/overview', async (c) => c.json(ok(await overview(deps, scopeOf(c)))))

  r.get('/numbers', validate('query', numberListQuerySchema), async (c) =>
    c.json(ok(await listNumbers(deps, scopeOf(c), c.req.valid('query')))),
  )

  r.post('/numbers', validate('json', numberCreateSchema), async (c) =>
    c.json(ok(await createQrNumber(deps, scopeOf(c), c.req.valid('json'))), 201),
  )

  r.get('/numbers/:id', id, async (c) =>
    c.json(ok(await getNumber(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.patch('/numbers/:id', id, validate('json', numberUpdateSchema), async (c) =>
    c.json(ok(await updateNumber(deps, scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )

  r.delete('/numbers/:id', id, validate('json', confirmDeleteSchema), async (c) =>
    c.json(ok(await deleteNumber(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/numbers/:id/connect', id, validate('json', numberQrConnectSchema), async (c) =>
    c.json(ok(await connectQr(deps, scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )

  r.post('/numbers/:id/active-route', id, validate('json', activeRouteSchema), async (c) =>
    c.json(
      ok(await setActiveRoute(deps, scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.get('/numbers/:id/routes/:routeId/status', route, async (c) => {
    const p = c.req.valid('param')
    return c.json(ok(await routeStatus(deps, scopeOf(c), p.id, p.routeId)))
  })

  r.post('/numbers/:id/routes/:routeId/unlink', route, async (c) => {
    const p = c.req.valid('param')
    return c.json(ok(await unlinkRoute(deps, scopeOf(c), p.id, p.routeId)))
  })

  r.delete(
    '/numbers/:id/routes/:routeId',
    route,
    validate('json', confirmDeleteSchema),
    async (c) => {
      const p = c.req.valid('param')
      return c.json(ok(await deleteRoute(deps, scopeOf(c), p.id, p.routeId)))
    },
  )

  r.get('/numbers/:id/routes/:routeId/templates', route, async (c) => {
    const p = c.req.valid('param')
    return c.json(ok(await routeTemplates(deps, scopeOf(c), p.id, p.routeId)))
  })

  r.post('/numbers/:id/routes/:routeId/templates/sync', route, async (c) => {
    const p = c.req.valid('param')
    return c.json(ok(await syncRouteTemplates(deps, scopeOf(c), p.id, p.routeId)))
  })

  r.post('/meta/discover', validate('json', metaDiscoverSchema), async (c) =>
    c.json(ok(await discoverMeta(deps, scopeOf(c), c.req.valid('json').accessToken))),
  )

  r.post('/meta/connect', validate('json', metaNumberConnectSchema), async (c) =>
    c.json(ok(await connectMeta(deps, scopeOf(c), c.req.valid('json')))),
  )

  r.post('/meta/embedded-signup', validate('json', metaEmbeddedSignupSchema), async (c) =>
    c.json(ok(await embeddedSignup(deps, scopeOf(c), c.req.valid('json')))),
  )
}
