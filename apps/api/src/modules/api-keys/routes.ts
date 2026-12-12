import { apiKeyCreateSchema, apiKeyUpdateSchema, idParamSchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'

/**
 * `/v1/api-keys` — todo el módulo es solo para admin (`api_keys:manage`; RLS igual).
 * La respuesta del POST lleva la clave completa UNA vez; nunca se vuelve a mostrar.
 */
export function apiKeysRoutes() {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(ok(await service.listApiKeys(scopeOf(c))))
  })

  r.post('/', validate('json', apiKeyCreateSchema), async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(ok(await service.createApiKey(scopeOf(c), c.req.valid('json'))), 201)
  })

  r.patch('/:id', id, validate('json', apiKeyUpdateSchema), async (c) =>
    c.json(
      ok(await service.updateApiKey(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/rotate', id, async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(ok(await service.rotateApiKey(scopeOf(c), c.req.valid('param').id)))
  })

  r.post('/:id/revoke', id, async (c) =>
    c.json(ok(await service.revokeApiKey(scopeOf(c), c.req.valid('param').id))),
  )

  r.delete('/:id', id, async (c) =>
    c.json(ok(await service.deleteApiKey(scopeOf(c), c.req.valid('param').id))),
  )

  return r
}
