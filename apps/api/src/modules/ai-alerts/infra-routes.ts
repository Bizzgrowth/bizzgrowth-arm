import { infraAlertsSettingsInputSchema, infraReportSchema, ok } from '@inmobiliaria/contracts'
import { type Context, Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { errors } from '../../lib/errors'
import { validate } from '../../middleware/validate'
import { equalSecret } from '../bot-gateway/auth'
import type { PlatformScope } from '../platform/service/common'
import type { AlertDeps } from './deliver'
import * as infra from './infra'

/**
 * Avisos del servidor de la PLATAFORMA (`/platform/infra/alerts*`, dentro de `platformRoutes`:
 * superadministrador + 2FA + Origin; el resto recibe el 404 genérico). Los destinos son los de
 * `/platform/ai/alerts/targets` con el tema `infra`.
 */
export function registerPlatformInfraRoutes(
  r: Hono<AppEnv>,
  deps: AlertDeps,
  scopeOfPlatform: (c: Context<AppEnv>) => PlatformScope,
) {
  r.get('/infra/alerts', async (c) => c.json(ok(await infra.getView(deps))))
  r.patch('/infra/alerts', validate('json', infraAlertsSettingsInputSchema), async (c) =>
    c.json(ok(await infra.updateSettings(deps, scopeOfPlatform(c), c.req.valid('json')))),
  )
  r.post('/infra/alerts/test', async (c) => c.json(ok(await infra.sendTest(deps))))
}

/**
 * `/internal/infra/*`: lo llama `scripts/vigilar.sh` por la red interna, DENTRO del contenedor de
 * la API (`docker exec`), con la clave de servicio (`API_SERVICE_KEY`). Caddy no deja pasar
 * `/api/internal*` desde Internet. Sin clave o con una inválida: el mismo 401 genérico.
 */
export function infraInternalRoutes(deps: Pick<AppDeps, keyof AlertDeps>) {
  const r = new Hono<AppEnv>()
  r.use(async (c, next) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const key = deps.env.API_SERVICE_KEY
    if (!token || !key || !equalSecret(token, key)) throw errors.unauthorized('Credencial inválida')
    await next()
  })
  r.get('/config', async (c) => {
    const s = await infra.getThresholds(deps)
    return c.json(ok({ enabled: s.enabled, thresholds: s.thresholds }))
  })
  r.post('/report', validate('json', infraReportSchema), async (c) =>
    c.json(ok(await infra.handleReport(deps, c.req.valid('json'), deps.integrations.clock.now()))),
  )
  return r
}
