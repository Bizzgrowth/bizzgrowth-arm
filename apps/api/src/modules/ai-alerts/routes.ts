import {
  aiAlertsSettingsInputSchema,
  aiAlertTargetInputSchema,
  aiAlertTargetUpdateSchema,
  aiAlertTestInputSchema,
  idParamSchema,
  ok,
} from '@inmobiliaria/contracts'
import { type Context, Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import type { PlatformScope } from '../platform/service/common'
import type { AlertDeps } from './deliver'
import * as targets from './targets'

/**
 * Avisos de la IA de la PLATAFORMA (`/platform/ai/alerts*`, dentro de `platformRoutes`:
 * superadministrador + 2FA + Origin; el resto recibe el 404 genérico).
 */
export function registerPlatformAlertRoutes(
  r: Hono<AppEnv>,
  deps: AlertDeps,
  scopeOfPlatform: (c: Context<AppEnv>) => PlatformScope,
) {
  const owner = (c: Context<AppEnv>) => ({ kind: 'platform' as const, scope: scopeOfPlatform(c) })
  r.get('/ai/alerts', async (c) => c.json(ok(await targets.getConfig(deps, owner(c)))))
  r.patch('/ai/alerts', validate('json', aiAlertsSettingsInputSchema), async (c) =>
    c.json(
      ok(await targets.setWindow(deps, scopeOfPlatform(c), c.req.valid('json').windowMinutes)),
    ),
  )
  r.post('/ai/alerts/targets', validate('json', aiAlertTargetInputSchema), async (c) =>
    c.json(ok(await targets.createTarget(deps, owner(c), c.req.valid('json'))), 201),
  )
  r.patch(
    '/ai/alerts/targets/:id',
    validate('param', idParamSchema),
    validate('json', aiAlertTargetUpdateSchema),
    async (c) =>
      c.json(
        ok(
          await targets.updateTarget(deps, owner(c), c.req.valid('param').id, c.req.valid('json')),
        ),
      ),
  )
  r.delete('/ai/alerts/targets/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await targets.deleteTarget(deps, owner(c), c.req.valid('param').id))),
  )
  r.post(
    '/ai/alerts/targets/:id/test',
    validate('param', idParamSchema),
    validate('json', aiAlertTestInputSchema),
    async (c) =>
      c.json(
        ok(
          await targets.testTarget(
            deps,
            owner(c),
            c.req.valid('param').id,
            c.req.valid('json').tenantId,
          ),
        ),
      ),
  )
}

/**
 * `/v1/tenant/ai-alerts*`: destinos de la INMOBILIARIA (solo su admin, `settings:manage`; RLS de
 * la sesión: un destino de otra inmobiliaria o de la plataforma es el mismo 404 que uno que no
 * existe).
 */
export function tenantAlertRoutes(deps: AlertDeps) {
  const r = new Hono<AppEnv>()
  const owner = (c: Context<AppEnv>) => ({ kind: 'tenant' as const, scope: scopeOf(c) })
  r.get('/', async (c) => c.json(ok(await targets.getConfig(deps, owner(c)))))
  r.get('/groups', async (c) => c.json(ok(await targets.listGroups(deps, scopeOf(c)))))
  r.post('/targets', validate('json', aiAlertTargetInputSchema), async (c) =>
    c.json(ok(await targets.createTarget(deps, owner(c), c.req.valid('json'))), 201),
  )
  r.patch(
    '/targets/:id',
    validate('param', idParamSchema),
    validate('json', aiAlertTargetUpdateSchema),
    async (c) =>
      c.json(
        ok(
          await targets.updateTarget(deps, owner(c), c.req.valid('param').id, c.req.valid('json')),
        ),
      ),
  )
  r.delete('/targets/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await targets.deleteTarget(deps, owner(c), c.req.valid('param').id))),
  )
  r.post('/targets/:id/test', validate('param', idParamSchema), async (c) =>
    c.json(ok(await targets.testTarget(deps, owner(c), c.req.valid('param').id, null))),
  )
  return r
}
