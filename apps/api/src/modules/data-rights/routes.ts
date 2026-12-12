import {
  dataRequestCloseSchema,
  dataRequestCreateSchema,
  dataRequestExtendSchema,
  dataRequestListQuerySchema,
  idParamSchema,
  leadSuppressInputSchema,
  ok,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { costlyLimit } from '../../middleware/costly-limit'
import { validate } from '../../middleware/validate'
import { contactHashKeys } from './contact-hash'
import { exportLead } from './export'
import {
  closeRequest,
  createRequest,
  extendRequest,
  listLeadRequests,
  listRequests,
} from './requests'
import { suppressLead } from './suppress'

/**
 * Derechos de los titulares (Ley 1581), montado en la raíz de `/v1`. Permisos en
 * `route-policies.ts`: leer solicitudes = leads:read; registrar/prorrogar/cerrar = leads:write;
 * exportar = leads:export (admin); suprimir = leads:delete (admin). Lead o solicitud ajenos o
 * inexistentes → el mismo 404. Exportar, suprimir y escribir solicitudes tienen límite propio por
 * usuario y por inmobiliaria (SEC-48, `middleware/costly-limit.ts`).
 */
export function dataRightsRoutes(deps: Pick<AppDeps, 'env' | 'storage' | 'rateLimiter'>) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  const keys = () => contactHashKeys(deps.env)
  const writeLimit = costlyLimit(deps, 'dataRequestWrite')

  r.get('/leads/:id/data-requests', id, async (c) =>
    c.json(ok({ items: await listLeadRequests(scopeOf(c), c.req.valid('param').id) })),
  )
  r.post(
    '/leads/:id/data-requests',
    writeLimit,
    id,
    validate('json', dataRequestCreateSchema),
    async (c) =>
      c.json(
        ok(await createRequest(scopeOf(c), c.req.valid('param').id, c.req.valid('json'), keys())),
        201,
      ),
  )
  r.get('/leads/:id/export', costlyLimit(deps, 'leadExport'), id, async (c) => {
    const data = await exportLead(scopeOf(c), c.req.valid('param').id)
    c.header('Cache-Control', 'no-store')
    return c.json(ok(data))
  })
  r.post(
    '/leads/:id/suppress',
    costlyLimit(deps, 'leadSuppress'),
    id,
    validate('json', leadSuppressInputSchema),
    async (c) =>
      c.json(
        ok(
          await suppressLead(
            scopeOf(c),
            { storage: deps.storage, hashKeys: keys() },
            c.req.valid('param').id,
          ),
        ),
      ),
  )

  r.get('/data-requests', validate('query', dataRequestListQuerySchema), async (c) =>
    c.json(ok(await listRequests(scopeOf(c), c.req.valid('query')))),
  )
  r.post(
    '/data-requests/:id/extend',
    writeLimit,
    id,
    validate('json', dataRequestExtendSchema),
    async (c) =>
      c.json(ok(await extendRequest(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )
  r.post(
    '/data-requests/:id/close',
    writeLimit,
    id,
    validate('json', dataRequestCloseSchema),
    async (c) =>
      c.json(ok(await closeRequest(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )
  return r
}
