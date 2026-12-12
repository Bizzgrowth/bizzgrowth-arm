import { externalSyncProviderSchema, idParamSchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { costlyLimit } from '../../middleware/costly-limit'
import { validate } from '../../middleware/validate'
import * as service from './service'

/**
 * sincronización con Wasi/Notion, montada en `/v1/integrations` (admin,
 * `integrations:manage`; contrato external-sync.ts). "Publicar todo" y "Sincronizar ahora"
 * tienen límite propio por usuario y por inmobiliaria (SEC-48).
 */
export function externalSyncRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const kind = validate('param', z.object({ kind: externalSyncProviderSchema }))
  const id = validate('param', idParamSchema)

  r.get('/sync/properties/:id', id, async (c) =>
    c.json(ok(await service.propertySyncStatus(deps, scopeOf(c), c.req.valid('param').id))),
  )
  r.post('/sync/properties/:id', costlyLimit(deps, 'externalSyncNow'), id, async (c) =>
    c.json(ok(await service.syncPropertyNow(deps, scopeOf(c), c.req.valid('param').id)), 202),
  )
  r.get('/:kind/sync', kind, async (c) =>
    c.json(ok(await service.syncSummary(deps, scopeOf(c), c.req.valid('param').kind))),
  )
  r.post('/:kind/sync', costlyLimit(deps, 'externalPublishAll'), kind, async (c) =>
    c.json(ok(await service.publishAll(deps, scopeOf(c), c.req.valid('param').kind)), 202),
  )
  return r
}
