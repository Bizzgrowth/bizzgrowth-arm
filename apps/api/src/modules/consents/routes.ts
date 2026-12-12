import { consentListQuerySchema, ok, uuidSchema } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { listConsents, listLeadConsents } from './service'

/**
 * Evidencia de autorizaciones de datos, montado en la raíz de `/v1`:
 *  - `GET /v1/leads/:id/consents` (leads:read; IP y navegador ocultos a solo lectura);
 *  - `GET /v1/consents` (audit:read = solo admin): todas las del tenant, paginadas.
 */
export function consentRoutes() {
  const r = new Hono<AppEnv>()
  r.get('/leads/:id/consents', validate('param', z.object({ id: uuidSchema })), async (c) =>
    c.json(ok({ items: await listLeadConsents(scopeOf(c), c.req.valid('param').id) })),
  )
  r.get('/consents', validate('query', consentListQuerySchema), async (c) =>
    c.json(ok(await listConsents(scopeOf(c), c.req.valid('query')))),
  )
  return r
}
