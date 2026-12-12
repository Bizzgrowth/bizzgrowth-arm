import { auditLogListQuerySchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'

/** `/v1/audit-log` — bitácora del tenant, solo admin (RLS: admins). */
export function auditRoutes() {
  const r = new Hono<AppEnv>()
  r.get('/', validate('query', auditLogListQuerySchema), async (c) =>
    c.json(ok(await service.listAuditLog(scopeOf(c), c.req.valid('query')))),
  )
  return r
}
