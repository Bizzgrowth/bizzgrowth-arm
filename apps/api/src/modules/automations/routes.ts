import { automationTypeSchema, automationUpdateSchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'

/**
 * `/v1/automations` — lectura: cualquier rol; edición: `automations:manage` (admin; RLS igual).
 * `PUT /:type` se acepta como alias de `PATCH /:type` (misma semántica de fusión parcial).
 */
export function automationsRoutes(deps: Pick<AppDeps, 'data'>) {
  const r = new Hono<AppEnv>()
  const typeParam = validate('param', z.object({ type: automationTypeSchema }))

  r.get('/', async (c) => c.json(ok(await service.listAutomations(deps, scopeOf(c)))))

  for (const method of ['patch', 'put'] as const) {
    r[method]('/:type', typeParam, validate('json', automationUpdateSchema), async (c) =>
      c.json(
        ok(
          await service.updateAutomation(
            scopeOf(c),
            c.req.valid('param').type,
            c.req.valid('json'),
          ),
        ),
      ),
    )
  }

  return r
}
