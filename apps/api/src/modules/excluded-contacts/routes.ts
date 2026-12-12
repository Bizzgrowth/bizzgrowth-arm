import {
  excludedContactCreateSchema,
  excludedContactListQuerySchema,
  idParamSchema,
  ok,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { contactHashKeys } from '../data-rights/contact-hash'
import * as service from './service'

/**
 * `/v1/excluded-contacts` — números a los que el bot no responde.
 * Lectura: cualquier rol. Escritura: `excluded_contacts:write` (admin/agent).
 */
export function excludedContactsRoutes(deps: Pick<AppDeps, 'env'>) {
  const r = new Hono<AppEnv>()

  r.get('/', validate('query', excludedContactListQuerySchema), async (c) =>
    c.json(
      ok(await service.listExcluded(scopeOf(c), c.req.valid('query'), contactHashKeys(deps.env))),
    ),
  )

  r.post('/', validate('json', excludedContactCreateSchema), async (c) =>
    c.json(ok(await service.createExcluded(scopeOf(c), c.req.valid('json'))), 201),
  )

  r.delete('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.deleteExcluded(scopeOf(c), c.req.valid('param').id))),
  )

  return r
}
