import {
  idParamSchema,
  ok,
  webhookDeliveryListQuerySchema,
  webhookDeliveryParamSchema,
  webhookEndpointCreateSchema,
  webhookEndpointUpdateSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import type { WebhookDeps } from './dispatcher'
import * as service from './service'

/**
 * `/v1/webhook-endpoints` — webhooks salientes. Solo admin (`api_keys:manage`, igual que
 * las API keys; RLS igual). Las respuestas con secreto llevan `Cache-Control: no-store`.
 */
export function webhookEndpointsRoutes(deps: WebhookDeps) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(ok(await service.listEndpoints(scopeOf(c))))
  })

  r.post('/', validate('json', webhookEndpointCreateSchema), async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(ok(await service.createEndpoint(deps, scopeOf(c), c.req.valid('json'))), 201)
  })

  r.get('/:id', id, async (c) =>
    c.json(ok(await service.getEndpoint(scopeOf(c), c.req.valid('param').id))),
  )

  r.patch('/:id', id, validate('json', webhookEndpointUpdateSchema), async (c) =>
    c.json(
      ok(
        await service.updateEndpoint(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
    ),
  )

  r.delete('/:id', id, async (c) =>
    c.json(ok(await service.deleteEndpoint(scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/rotate-secret', id, async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(ok(await service.rotateSecret(deps, scopeOf(c), c.req.valid('param').id)))
  })

  r.post('/:id/test', id, async (c) =>
    c.json(ok(await service.sendTest(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/deliveries', id, validate('query', webhookDeliveryListQuerySchema), async (c) =>
    c.json(
      ok(await service.listDeliveries(scopeOf(c), c.req.valid('param').id, c.req.valid('query'))),
    ),
  )

  r.post(
    '/:id/deliveries/:deliveryId/retry',
    validate('param', webhookDeliveryParamSchema),
    async (c) => {
      const p = c.req.valid('param')
      return c.json(ok(await service.retryDelivery(deps, scopeOf(c), p.id, p.deliveryId)))
    },
  )

  return r
}
