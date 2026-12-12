import {
  idParamSchema,
  moderationDecisionSchema,
  moderationMediaQuerySchema,
  moderationPropertyQuerySchema,
  ok,
  partnerRequestApproveSchema,
  partnerRequestListQuerySchema,
  partnerRequestUpdateSchema,
  platformAuditQuerySchema,
  platformTenantListQuerySchema,
  platformTenantSuspendSchema,
  platformTenantUpdateSchema,
} from '@inmobiliaria/contracts'
import { type Context, Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { validate } from '../../middleware/validate'
import { registerPlatformInfraRoutes } from '../ai-alerts/infra-routes'
import { registerPlatformAlertRoutes } from '../ai-alerts/routes'
import { registerAiProviderRoutes } from '../ai-providers/routes'
import * as moderation from '../moderation/queue'
import { authorizePlatformRoute, requirePlatformAdmin } from './middleware'
import * as service from './service'

type Deps = Pick<
  AppDeps,
  'auth' | 'cipher' | 'data' | 'dbs' | 'email' | 'env' | 'logger' | 'storage' | 'integrations'
>

function scopeOf(c: Context<AppEnv>): service.PlatformScope {
  return { actor: c.var.platform, clientIp: c.var.clientIp, log: c.var.log }
}

/**
 * `/platform/*` — consola de plataforma. Ver contracts/platform.ts (contratos) y
 * contracts/route-policies.ts (`PLATFORM_ROUTE_POLICIES`). Respuestas `no-store` (cabeceras de
 * seguridad globales) y fuera del rate limit por tenant: aplica el límite por IP global.
 */
export function platformRoutes(deps: Deps) {
  const r = new Hono<AppEnv>()
  r.use(requirePlatformAdmin(deps))
  r.use(authorizePlatformRoute())

  r.get('/me', (c) => c.json(ok(service.me(scopeOf(c)))))
  r.get('/overview', async (c) => c.json(ok(await service.overview(deps))))

  r.get('/partner-requests', validate('query', partnerRequestListQuerySchema), async (c) =>
    c.json(ok(await service.listRequests(deps, c.req.valid('query')))),
  )
  r.get('/partner-requests/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.getRequest(deps, c.req.valid('param').id))),
  )
  r.patch(
    '/partner-requests/:id',
    validate('param', idParamSchema),
    validate('json', partnerRequestUpdateSchema),
    async (c) =>
      c.json(
        ok(
          await service.updateRequest(
            deps,
            scopeOf(c),
            c.req.valid('param').id,
            c.req.valid('json'),
          ),
        ),
      ),
  )
  r.post(
    '/partner-requests/:id/approve',
    validate('param', idParamSchema),
    validate('json', partnerRequestApproveSchema),
    async (c) =>
      c.json(
        ok(
          await service.approveRequest(
            deps,
            scopeOf(c),
            c.req.valid('param').id,
            c.req.valid('json'),
          ),
        ),
        201,
      ),
  )

  r.get('/tenants', validate('query', platformTenantListQuerySchema), async (c) =>
    c.json(ok(await service.listTenants(deps, c.req.valid('query')))),
  )
  r.get('/tenants/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.getTenant(deps, c.req.valid('param').id))),
  )
  r.patch(
    '/tenants/:id',
    validate('param', idParamSchema),
    validate('json', platformTenantUpdateSchema),
    async (c) =>
      c.json(
        ok(
          await service.updateTenant(
            deps,
            scopeOf(c),
            c.req.valid('param').id,
            c.req.valid('json'),
          ),
        ),
      ),
  )
  r.post(
    '/tenants/:id/suspend',
    validate('param', idParamSchema),
    validate('json', platformTenantSuspendSchema),
    async (c) =>
      c.json(
        ok(
          await service.setTenantStatus(
            deps,
            scopeOf(c),
            c.req.valid('param').id,
            'suspended',
            c.req.valid('json').reason,
          ),
        ),
      ),
  )
  r.post('/tenants/:id/reactivate', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.setTenantStatus(deps, scopeOf(c), c.req.valid('param').id, 'active'))),
  )
  r.post('/tenants/:id/resend-invite', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.resendTenantInvite(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/audit-log', validate('query', platformAuditQuerySchema), async (c) =>
    c.json(ok(await service.listAudit(deps, c.req.valid('query')))),
  )

  // --- Moderación de contenido --------------------------
  // Contador barato del menú (dos conteos sobre índices parciales).
  r.get('/moderation/alerts/count', async (c) => c.json(ok(await moderation.alertCount(deps))))
  r.get('/moderation/properties', validate('query', moderationPropertyQuerySchema), async (c) =>
    c.json(ok(await moderation.listProperties(deps, c.req.valid('query')))),
  )
  r.get('/moderation/properties/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await moderation.getProperty(deps, c.req.valid('param').id))),
  )
  r.post(
    '/moderation/properties/:id/decision',
    validate('param', idParamSchema),
    validate('json', moderationDecisionSchema),
    async (c) =>
      c.json(
        ok(
          await moderation.decideProperty(
            deps,
            service.decisionActor(scopeOf(c)),
            c.req.valid('param').id,
            c.req.valid('json'),
          ),
        ),
      ),
  )
  r.get('/moderation/media', validate('query', moderationMediaQuerySchema), async (c) =>
    c.json(ok(await moderation.listMedia(deps, c.req.valid('query')))),
  )
  r.get('/moderation/media/:id/preview', validate('param', idParamSchema), async (c) => {
    const bytes = await moderation.mediaPreview(deps, c.req.valid('param').id)
    return c.body(new Uint8Array(bytes).buffer as ArrayBuffer, 200, {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    })
  })
  r.post(
    '/moderation/media/:id/decision',
    validate('param', idParamSchema),
    validate('json', moderationDecisionSchema),
    async (c) =>
      c.json(
        ok(
          await moderation.decideMedia(
            deps,
            service.decisionActor(scopeOf(c)),
            c.req.valid('param').id,
            c.req.valid('json'),
          ),
        ),
      ),
  )

  // --- Proveedores de IA de la plataforma -----------------------------------------
  registerAiProviderRoutes(r, deps, scopeOf)
  registerPlatformAlertRoutes(r, deps, scopeOf)
  registerPlatformInfraRoutes(r, deps, scopeOf)

  return r
}
