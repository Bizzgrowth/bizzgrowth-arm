import {
  advisorAvailabilityInputSchema,
  advisorBlockInputSchema,
  idParamSchema,
  ok,
  uuidSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'

/**
 * Agenda de los asesores: `/v1/team/:id/availability|blocks` (lectura `team:read`,
 * escritura `team:manage`) y `/v1/profile/availability` (la propia: `profile:read|write`).
 * Los permisos los aplica `authorizeRoute` según `route-policies.ts`.
 */
export function advisorAvailabilityRoutes() {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  const blockParam = validate('param', z.object({ id: uuidSchema, blockId: uuidSchema }))

  r.get('/team/:id/availability', id, async (c) =>
    c.json(ok(await service.getAvailability(scopeOf(c), c.req.valid('param').id))),
  )
  r.put('/team/:id/availability', id, validate('json', advisorAvailabilityInputSchema), async (c) =>
    c.json(
      ok(
        await service.replaceAvailability(scopeOf(c), c.req.valid('param').id, c.req.valid('json')),
      ),
    ),
  )
  r.post('/team/:id/blocks', id, validate('json', advisorBlockInputSchema), async (c) =>
    c.json(
      ok(await service.createBlock(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
      201,
    ),
  )
  r.delete('/team/:id/blocks/:blockId', blockParam, async (c) => {
    const p = c.req.valid('param')
    return c.json(ok(await service.deleteBlock(scopeOf(c), p.id, p.blockId)))
  })

  r.get('/profile/availability', async (c) =>
    c.json(ok(await service.getOwnAvailability(scopeOf(c)))),
  )
  r.put('/profile/availability', validate('json', advisorAvailabilityInputSchema), async (c) => {
    const scope = scopeOf(c)
    return c.json(
      ok(await service.replaceAvailability(scope, service.ownUserId(scope), c.req.valid('json'))),
    )
  })
  // el asesor marca sus propios bloqueos (vacaciones, reuniones) desde su perfil.
  r.post('/profile/blocks', validate('json', advisorBlockInputSchema), async (c) => {
    const scope = scopeOf(c)
    return c.json(
      ok(await service.createBlock(scope, service.ownUserId(scope), c.req.valid('json'))),
      201,
    )
  })
  r.delete(
    '/profile/blocks/:blockId',
    validate('param', z.object({ blockId: uuidSchema })),
    async (c) => {
      const scope = scopeOf(c)
      return c.json(
        ok(
          await service.deleteBlock(scope, service.ownUserId(scope), c.req.valid('param').blockId),
        ),
      )
    },
  )
  return r
}
