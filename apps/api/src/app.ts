import { type Health, ok } from '@inmobiliaria/contracts'
import { type Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import { requestId } from 'hono/request-id'
import { requireMfaSetup } from './auth/mfa-policy'
import { authRoutes } from './auth/routes'
import type { AppDeps, AppEnv } from './context'
import { ipBucket } from './lib/ip-bucket'
import { createMediaSigner, mediaSigningSecret } from './lib/media-access'
import { deniedAccessAudit } from './middleware/access-audit'
import { apiKeyRateLimit, requireAuth } from './middleware/auth'
import { assertRoutePolicies, authorizeRoute, redactResponse } from './middleware/authorize'
import { bodyLimit } from './middleware/body-limit'
import { clientIp } from './middleware/client-ip'
import { csrfOrigin } from './middleware/csrf-origin'
import { errorHandler, notFoundHandler } from './middleware/error-handler'
import { httpCache } from './middleware/http-cache'
import { requestLog } from './middleware/request-log'
import { securityHeaders } from './middleware/security-headers'
import { signPrivateMedia } from './middleware/sign-private-media'
import { advisorAvailabilityRoutes } from './modules/advisor-availability/routes'
import { agendaRoutes } from './modules/agenda/routes'
import { infraInternalRoutes } from './modules/ai-alerts/infra-routes'
import { tenantAlertRoutes } from './modules/ai-alerts/routes'
import { apiKeysRoutes } from './modules/api-keys/routes'
import { appointmentsRoutes } from './modules/appointments/routes'
import { assistantRoutes } from './modules/assistant/routes'
import { auditRoutes } from './modules/audit/routes'
import { automationsRoutes } from './modules/automations/routes'
import { billingRoutes, stripeWebhookRoutes } from './modules/billing/routes'
import { botGatewayRoutes } from './modules/bot-gateway/routes'
import { channelRoutes } from './modules/channels/routes'
import { consentRoutes } from './modules/consents/routes'
import { copilotRoutes } from './modules/copilot/routes'
import { voiceHookRoutes } from './modules/copilot-voice/hooks'
import { copilotVoiceRoutes } from './modules/copilot-voice/routes'
import { dashboardRoutes } from './modules/dashboard/routes'
import { dataRightsRoutes } from './modules/data-rights/routes'
import { documentsRoutes } from './modules/documents/routes'
import { escalationsRoutes } from './modules/escalations/routes'
import { excludedContactsRoutes } from './modules/excluded-contacts/routes'
import { externalSyncRoutes } from './modules/external-sync/routes'
import { extractionRoutes } from './modules/extraction/routes'
import { geoRoutes, prewarmNearbyOnSave, publicGeoRoutes } from './modules/geo/routes'
import { importsRoutes } from './modules/imports/routes'
import { inboxConversationRoutes, inboxRoutes } from './modules/inbox/routes'
import { inboxChatRoutes, inboxToolsRoutes } from './modules/inbox/tools-routes'
import { inboxGroupRoutes } from './modules/inbox-groups/routes'
import { inboxExtraRoutes, inboxMessageRoutes } from './modules/inbox-messages/routes'
import { integrationsRoutes } from './modules/integrations/routes'
import { conversationsRoutes, leadsRoutes } from './modules/leads/routes'
import { messagingRoutes } from './modules/messaging/routes'
import { monitorRoutes } from './modules/monitor/routes'
import { ownersRoutes, propertyOwnerAvailabilityRoutes } from './modules/owners/routes'
import { platformRoutes } from './modules/platform/routes'
import { propertiesRoutes } from './modules/properties/routes'
import { publicLegalRoutes } from './modules/public/legal-company'
import { publicCatalogRoutes, publicPortalRoutes, seoRoutes } from './modules/public/routes'
import { publicSavedRoutes } from './modules/public/saved'
import { seoHomeRoutes } from './modules/public/seo-home'
import { openApiRoutes, whoamiRoutes } from './modules/public-api/routes'
import { robotsRoutes } from './modules/robots/routes'
import { settingsRoutes } from './modules/settings/routes'
import { teamReportsRoutes } from './modules/team-reports/routes'
import { usersRoutes } from './modules/users/routes'
import { webhookRoutes } from './modules/webhooks/routes'
import { webhookEndpointsRoutes } from './modules/webhooks-out/routes'
import { whatsappRoutes } from './modules/whatsapp/routes'
import { realtimeRoutes } from './realtime/routes'
import { mediaRoutes } from './routes/media'
import { publicRoutes } from './routes/reserved'

export type { AppDeps } from './context'

/**
 * ¿La petición llegó por la red interna, sin pasar por el proxy? Caddy fija SIEMPRE
 * `X-Forwarded-For` (`hacia_api` del Caddyfile) y la API no se publica: desde Internet no se
 * puede llegar sin esa cabecera. Solo decide cuánto detalle da `/health`.
 */
const isInternalCall = (c: Context<AppEnv>) => !c.req.header('x-forwarded-for')

/**
 * Composición de la API. Orden de middlewares globales:
 *   request-id → IP del cliente → log → cabeceras de seguridad (+ X-Robots-Tag y no-store) →
 *   caché HTTP (ETag/304 en GET JSON, ver middleware/http-cache) → CORS → rate limit por IP →
 *   límite de cuerpo (JSON; las subidas multipart y tus tienen su propio límite).
 * Grupos de rutas:
 *   /health · /media/* · /auth/* (Better Auth + registro + me + seguridad) ·
 *   /seo/* (robots.txt, sitemap.xml, llms.txt y documentos del catálogo) · /v1/openapi.json (público) ·
 *   /platform/* (consola de plataforma: `platform_admins` + 2FA; resto → 404) ·
 *   /v1/* (sesión o API key; rate limit por tenant y por clave; autorización central por la
 *   matriz de contracts: 404 si el actor no ve el recurso, 403 si no puede la acción; auditoría
 *   de accesos denegados; redacción de campos por actor) · /public/* · /webhooks/* · /internal/bot/*
 * TODA ruta declara su permiso (packages/contracts/src/route-policies.ts): si falta alguna,
 * `createApp` lanza y la API no arranca.
 */
export function createApp(deps: AppDeps) {
  const { env, logger } = deps
  const app = new Hono<AppEnv>()

  app.use(requestId())
  app.use(clientIp(env.TRUST_PROXY))
  app.use(requestLog(logger))
  app.use(securityHeaders())
  app.use(httpCache())
  app.use(
    cors({
      origin: [env.PUBLIC_APP_URL, ...env.BETTER_AUTH_TRUSTED_ORIGINS],
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      exposeHeaders: ['X-Request-Id', 'RateLimit-Limit', 'RateLimit-Remaining', 'Retry-After'],
      maxAge: 600,
    }),
  )
  // Rate limit por IP. IPv6 por /64 (SEC-47): rotar direcciones dentro del prefijo propio no da
  // cupo nuevo. nada público queda sin límite. `/health` solo se exime cuando lo llama el
  // healthcheck por la red interna (sin `X-Forwarded-For`; por fuera Caddy SIEMPRE lo fija) y
  // `/media/*` (archivos privados y URL firmadas que Caddy no sirve del disco) tiene una cubeta
  // propia y más amplia: una bandeja con muchos adjuntos no gasta el cupo de la API.
  const ipLimit = deps.rateLimiter.middleware('ip', env.RATE_LIMIT_MAX, (c) =>
    ipBucket(c.var.clientIp),
  )
  const mediaIpLimit = deps.rateLimiter.middleware('ip-media', env.RATE_LIMIT_MEDIA_MAX, (c) =>
    ipBucket(c.var.clientIp),
  )
  app.use(async (c, next) => {
    if (c.req.path === '/health' && isInternalCall(c)) return next()
    if (c.req.path.startsWith('/media/')) return mediaIpLimit(c, next)
    // Partes de una subida reanudable (2 GB = 128 partes): las cubre el límite por tenant.
    if (
      (c.req.method === 'PATCH' || c.req.method === 'HEAD') &&
      c.req.path.startsWith('/v1/properties/media/uploads/')
    ) {
      return next()
    }
    return ipLimit(c, next)
  })
  const jsonLimit = bodyLimit(env.BODY_LIMIT_BYTES)
  app.use(async (c, next) => {
    const type = c.req.header('content-type') ?? ''
    // multipart: límite por ruta. Partes de subidas reanudables (tus): se escriben en streaming
    // al disco/S3 y el tamaño total lo valida el servidor tus (Upload-Length).
    // Solo en /v1 (tras la sesión): en webhooks y bot-gateway el tipo lo elige quien llama y
    // el cuerpo se lee entero antes de verificar la firma (revisión 6.2, SEC-03).
    const upload =
      type.startsWith('multipart/form-data') || type === 'application/offset+octet-stream'
    if (upload && c.req.path.startsWith('/v1/')) {
      return next()
    }
    return jsonLimit(c, next)
  })

  app.onError(errorHandler(logger))
  app.notFound(notFoundHandler)

  // Salud: consulta a Postgres y estado de la cola; 503 si la base o pg-boss no contestan. Redis
  // se informa pero no tumba la salud: sin él la API sigue con el respaldo en PostgreSQL.
  // Pública: sin versión ni tiempo activo (la versión la ve el administrador en
  // GET /v1/monitor/tool-health). por fuera (a través de Caddy) solo el estado y la base;
  // qué piezas internas hay (cola, Redis) y cómo están solo se responde por la red interna
  // (healthcheck del contenedor y `scripts/vigilar.sh`).
  app.get('/health', async (c) => {
    let dbStatus: 'ok' | 'error' = 'ok'
    try {
      await deps.ping()
    } catch (err) {
      dbStatus = 'error'
      c.get('log').warn({ err }, 'health: la base de datos no responde')
    }
    // Cola pg-boss (latido de startJobs): sin ella no hay bot, outbox ni multimedia.
    const jobs = deps.jobsHealth?.()
    const healthy = dbStatus === 'ok' && jobs !== 'error'
    const data: Health = {
      status: healthy ? 'ok' : 'degraded',
      service: 'api',
      checks: {
        db: dbStatus,
        ...(isInternalCall(c)
          ? { ...(jobs ? { jobs } : {}), ...(deps.redis ? { redis: deps.redis.health() } : {}) }
          : {}),
      },
    }
    return c.json(ok(data), healthy ? 200 : 503)
  })

  const mediaSigner = createMediaSigner(mediaSigningSecret(env), env.MEDIA_URL_TTL_SECONDS)
  app.route('/media', mediaRoutes(deps, { session: deps, signer: mediaSigner }))
  app.route('/auth', authRoutes(deps))
  app.route('/public', publicRoutes())
  app.route('/public', publicLegalRoutes(deps))
  app.route('/public/catalog', publicGeoRoutes(deps))
  app.route('/public/catalog', publicCatalogRoutes(deps))
  app.route('/public/portal', publicPortalRoutes(deps))
  app.route('/public/portal', publicSavedRoutes(deps))
  app.route('/seo', robotsRoutes(deps))
  app.route('/seo', seoRoutes(deps))
  // documento del inicio y de las búsquedas indexables (desde el inventario).
  app.route('/seo', seoHomeRoutes(deps))
  app.route('/webhooks/stripe', stripeWebhookRoutes(deps))
  // agente de voz de las llamadas de WhatsApp al copiloto (secreto por inmobiliaria / HMAC).
  app.route('/webhooks/voice', voiceHookRoutes(deps))
  app.route('/webhooks', webhookRoutes(deps))
  app.route('/internal/bot', botGatewayRoutes(deps))
  // reporte de la vigilancia del servidor (solo red interna; Caddy bloquea /api/internal*).
  app.route('/internal/infra', infraInternalRoutes(deps))
  // Consola de plataforma: superadministradores con 2FA; resto de actores → 404.
  app.route('/platform', platformRoutes(deps))

  // Documento OpenAPI público: registrado ANTES del grupo /v1 para no exigir credencial.
  app.route('/v1', openApiRoutes(deps))

  const v1 = new Hono<AppEnv>()
  // CSRF: escrituras con cookie solo desde el origen de la app (SameSite=Lax no basta).
  v1.use(csrfOrigin([env.PUBLIC_APP_URL, ...env.BETTER_AUTH_TRUSTED_ORIGINS]))
  v1.use(requireAuth(deps, { apiKeys: true }))
  v1.use(requireMfaSetup())
  v1.use(
    deps.rateLimiter.middleware('tenant', env.RATE_LIMIT_TENANT_MAX, (c) => c.var.auth.tenant.id),
  )
  v1.use(apiKeyRateLimit(deps))
  v1.use(deniedAccessAudit(deps))
  v1.use(authorizeRoute())
  // Firma las URLs de archivos privados que el actor puede leer (corre DESPUÉS de la redacción).
  v1.use(signPrivateMedia(deps.storage, mediaSigner))
  v1.use(redactResponse())
  v1.route('/', realtimeRoutes(deps))
  v1.use('/properties/*', prewarmNearbyOnSave(deps))
  v1.route('/', whoamiRoutes())
  v1.route('/properties/extract', extractionRoutes(deps))
  v1.route('/properties', propertiesRoutes(deps))
  v1.route('/users', usersRoutes(deps))
  v1.route('/tenant/ai-alerts', tenantAlertRoutes(deps))
  v1.route('/tenant/copilot/voice', copilotVoiceRoutes(deps))
  v1.route('/tenant/copilot', copilotRoutes(deps))
  v1.route('/tenant', settingsRoutes(deps))
  v1.route('/assistant', assistantRoutes(deps))
  v1.route('/owners', ownersRoutes())
  v1.route('/', propertyOwnerAvailabilityRoutes())
  v1.route('/leads', leadsRoutes(deps))
  v1.route('/conversations', conversationsRoutes())
  v1.route('/excluded-contacts', excludedContactsRoutes(deps))
  v1.route('/automations', automationsRoutes(deps))
  v1.route('/api-keys', apiKeysRoutes())
  v1.route('/webhook-endpoints', webhookEndpointsRoutes(deps))
  v1.route('/audit-log', auditRoutes())
  v1.route('/', consentRoutes())
  v1.route('/', dataRightsRoutes(deps))
  v1.route('/escalations', escalationsRoutes(deps))
  v1.route('/appointments', appointmentsRoutes())
  v1.route('/', advisorAvailabilityRoutes())
  v1.route('/', agendaRoutes())
  v1.route('/billing', billingRoutes(deps))
  v1.route('/dashboard', dashboardRoutes(deps))
  v1.route('/team-reports', teamReportsRoutes(deps))
  v1.route('/monitor', monitorRoutes(deps))
  v1.route('/whatsapp', whatsappRoutes(deps))
  v1.route('/channels', channelRoutes(deps))
  v1.route('/conversations', messagingRoutes(deps))
  v1.route('/conversations', inboxConversationRoutes(deps))
  // antes de `inboxRoutes` (sus rutas fijas ganan a `/inbox/:id`).
  v1.route('/conversations', inboxChatRoutes(deps))
  v1.route('/inbox', inboxToolsRoutes(deps))
  // adjuntos y acciones sobre mensajes; `/inbox/settings|starred` antes de `/inbox/:id`.
  v1.route('/conversations', inboxMessageRoutes(deps))
  v1.route('/inbox', inboxExtraRoutes())
  // grupos de WhatsApp (antes de `/inbox/:id`).
  v1.route('/inbox', inboxGroupRoutes())
  v1.route('/inbox', inboxRoutes(deps))
  v1.route('/integrations', integrationsRoutes(deps))
  v1.route('/integrations', externalSyncRoutes(deps))
  v1.route('/documents', documentsRoutes(deps))
  v1.route('/geo', geoRoutes(deps))
  v1.route('/imports', importsRoutes(deps))
  app.route('/v1', v1)

  assertRoutePolicies(app)
  return app
}

export type App = ReturnType<typeof createApp>
