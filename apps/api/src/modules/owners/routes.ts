import {
  availabilityReplaceSchema,
  idParamSchema,
  ok,
  ownerCreateSchema,
  ownerListQuerySchema,
  ownerUpdateSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'

/**
 * `/v1/owners` — propietarios y su disponibilidad.
 * Lectura: cualquier rol. Escritura (incluido borrar): `owners:write` (admin/agent; RLS igual).
 */
export function ownersRoutes() {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/', validate('query', ownerListQuerySchema), async (c) =>
    c.json(ok(await service.listOwners(scopeOf(c), c.req.valid('query')))),
  )

  r.post('/', validate('json', ownerCreateSchema), async (c) =>
    c.json(ok(await service.createOwner(scopeOf(c), c.req.valid('json'))), 201),
  )

  r.get('/:id', id, async (c) =>
    c.json(ok(await service.getOwner(scopeOf(c), c.req.valid('param').id))),
  )

  r.patch('/:id', id, validate('json', ownerUpdateSchema), async (c) =>
    c.json(ok(await service.updateOwner(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )

  r.delete('/:id', id, async (c) =>
    c.json(ok(await service.deleteOwner(scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/availability', id, async (c) =>
    c.json(ok(await service.getAvailability(scopeOf(c), c.req.valid('param').id))),
  )

  r.put('/:id/availability', id, validate('json', availabilityReplaceSchema), async (c) =>
    c.json(
      ok(
        await service.replaceAvailability(scopeOf(c), c.req.valid('param').id, c.req.valid('json')),
      ),
    ),
  )

  return r
}

/**
 * `GET /v1/properties/:id/owner-availability` (contrato de owners). Se monta en `/v1` para no
 * tocar el módulo de propiedades.
 */
export function propertyOwnerAvailabilityRoutes() {
  const r = new Hono<AppEnv>()
  r.get('/properties/:id/owner-availability', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.propertyOwnerAvailability(scopeOf(c), c.req.valid('param').id))),
  )
  return r
}
