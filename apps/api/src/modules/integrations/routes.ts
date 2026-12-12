import { integrationKindSchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'

/**
 * `/v1/integrations` (admin, `integrations:manage`) — contrato integrations.ts.
 * Los secretos son de solo escritura: la respuesta solo dice qué claves existen.
 */
export function integrationsRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const kind = validate('param', z.object({ kind: integrationKindSchema }))
  const body = validate(
    'json',
    z.object({
      enabled: z.boolean().optional(),
      config: z.unknown().optional(),
      secrets: z.record(z.string(), z.string().trim().min(1).max(4096).nullable()).optional(),
    }),
  )

  r.get('/', async (c) => c.json(ok(await service.listIntegrations(deps, scopeOf(c)))))
  r.get('/:kind', kind, async (c) =>
    c.json(ok(await service.getIntegration(deps, scopeOf(c), c.req.valid('param').kind))),
  )
  r.put('/:kind', kind, body, async (c) =>
    c.json(
      ok(
        await service.updateIntegration(
          deps,
          scopeOf(c),
          c.req.valid('param').kind,
          c.req.valid('json'),
        ),
      ),
    ),
  )
  r.post('/:kind/test', kind, async (c) =>
    c.json(ok(await service.testIntegration(deps, scopeOf(c), c.req.valid('param').kind))),
  )
  r.delete('/:kind', kind, async (c) =>
    c.json(ok(await service.deleteIntegration(deps, scopeOf(c), c.req.valid('param').kind))),
  )
  return r
}
