import { idParamSchema, inboxGroupsQuerySchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'

/*
 * Grupos de WhatsApp en la Bandeja (contrato `contracts/src/inbox-groups.ts`, permisos en
 * `route-policies-inbox.ts`): `/v1/inbox/groups` (lista), `/:id` (panel del grupo) y `/:id/read`.
 * Se monta ANTES de `inboxRoutes` (su `/inbox/:id` capturaría `groups`).
 */
export function inboxGroupRoutes() {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/groups', validate('query', inboxGroupsQuerySchema), async (c) =>
    c.json(ok(await service.listGroups(scopeOf(c), c.req.valid('query')))),
  )

  r.get('/groups/:id', id, async (c) =>
    c.json(ok(await service.getGroup(scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/groups/:id/read', id, async (c) =>
    c.json(ok(await service.markGroupRead(scopeOf(c), c.req.valid('param').id))),
  )

  return r
}
