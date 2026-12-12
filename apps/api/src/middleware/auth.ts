import { API_KEY_SCOPES, type ApiKeyScope, type TenantPlan } from '@inmobiliaria/contracts'
import { isAPIError } from 'better-auth/api'
import type { Context, MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv, AuthContext } from '../context'
import { type TenantContext, withTenant } from '../db/tenant'
import {
  apiKeyRole,
  bearerToken,
  findActiveApiKey,
  loadApiKeyPrincipal,
  looksLikeApiKey,
  touchApiKey,
} from '../lib/api-key-auth'
import { AppError, errors } from '../lib/errors'

type AuthDeps = Pick<AppDeps, 'auth' | 'dbs' | 'data' | 'logger' | 'rateLimiter'>

const isScope = (v: string): v is ApiKeyScope => (API_KEY_SCOPES as readonly string[]).includes(v)

function setDb(c: Context<AppEnv>, deps: Pick<AppDeps, 'dbs'>, auth: AuthContext) {
  c.set('auth', auth)
  const ctx: TenantContext = {
    tenantId: auth.tenant.id,
    userId: auth.userId,
    role: auth.role,
    // lo que hace una API key no lo hizo su creador en el panel (trigger de citas).
    ...(auth.apiKey ? { actor: 'api' as const } : {}),
  }
  c.set('db', {
    run: (fn, options) => withTenant(deps.dbs.app, ctx, fn, options),
    read: (fn) => withTenant(deps.dbs.app, ctx, fn, { readOnly: true }),
  })
}

/**
 * Autenticación por API key (`Authorization: Bearer imb_…`) en `/v1/*`:
 *  - Clave inválida, revocada, vencida o huérfana → 401 genérico (no se dice cuál).
 *  - Qué operaciones admite (registro `PUBLIC_API_OPERATIONS`) y con qué scope lo decide
 *    `authorizeRoute` (middleware/authorize.ts): fuera del registro → 404 genérico.
 *  - Rol efectivo agent/read_only según scopes (nunca admin).
 *  - Límite propio por clave: `apiKeyRateLimit` (montado tras el límite por tenant).
 *  - Contexto RLS del tenant de la clave y del usuario que la creó (aislamiento en la BD).
 */
async function authenticateApiKey(c: Context<AppEnv>, deps: AuthDeps, token: string) {
  const key = await findActiveApiKey(deps, token)
  if (!key) throw errors.unauthorized()
  const principal = await loadApiKeyPrincipal(deps, key)
  if (!principal) throw errors.unauthorized()
  touchApiKey(deps, key)
  const auth: AuthContext = {
    userId: principal.user.id,
    sessionId: `api_key:${key.id}`,
    sessionExpiresAt: key.expiresAt ?? new Date(8.64e15),
    email: principal.user.email,
    fullName: principal.user.fullName,
    role: apiKeyRole(key),
    tenant: principal.tenant,
    apiKey: {
      id: key.id,
      name: key.name,
      scopes: key.scopes.filter(isScope),
      rateLimitPerMinute: key.rateLimitPerMinute,
      expiresAt: key.expiresAt,
    },
  }
  setDb(c, deps, auth)
}

/**
 * Carga la sesión de Better Auth (cookie) + perfil + tenant — o una API key del tenant
 * (`Authorization: Bearer imb_…`, ver `authenticateApiKey`) — y deja en el contexto:
 *   c.var.auth  → { userId, role, tenant, apiKey?, … }
 *   c.var.db    → run()/read() = transacción `withTenant` con ese contexto (RLS)
 * Sin sesión válida → 401 UNAUTHORIZED; usuario desactivado → 403 ACCOUNT_DISABLED.
 */
export function requireAuth(
  deps: AuthDeps,
  opts: { apiKeys?: boolean } = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = bearerToken(c.req.header('authorization'))
    if (token) {
      // Las API keys solo valen en /v1 (registro de la API pública); en otras rutas
      // autenticadas (/auth/me, /media privados) la ruta "no existe" para ellas.
      if (!opts.apiKeys) throw errors.notFound()
      if (!looksLikeApiKey(token)) throw errors.unauthorized()
      await authenticateApiKey(c, deps, token)
      return next()
    }
    let session: Awaited<ReturnType<typeof deps.auth.api.getSession>>
    try {
      session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    } catch (err) {
      if (isAPIError(err)) {
        const body = err.body as { code?: string; message?: string } | undefined
        if (body?.code === 'ACCOUNT_DISABLED') {
          throw new AppError(403, 'ACCOUNT_DISABLED', body.message ?? 'Usuario desactivado')
        }
        throw errors.unauthorized()
      }
      throw err
    }
    if (!session) throw errors.unauthorized()
    setDb(c, deps, {
      userId: session.user.id,
      sessionId: session.session.id,
      sessionExpiresAt: new Date(session.session.expiresAt),
      email: session.user.email,
      fullName: session.user.name,
      role: session.user.role,
      tenant: {
        id: session.tenant.id,
        name: session.tenant.name,
        slug: session.tenant.slug,
        logoUrl: session.tenant.logoUrl ?? null,
        plan: session.tenant.plan as TenantPlan,
      },
      mfaSetupRequired: session.session.mfaSetupRequired === true,
      mfaRequired: session.session.mfaRequired === true,
      twoFactorEnabled: session.user.twoFactorEnabled === true,
    })
    await next()
  }
}

/**
 * Límite propio de cada API key (`rate_limit_per_minute`, ventana de 60 s) → 429 +
 * Retry-After. Se monta DESPUÉS del límite por tenant para que las cabeceras `RateLimit-*`
 * de la respuesta sean las de la clave. Sin API key no hace nada.
 */
export function apiKeyRateLimit(deps: Pick<AppDeps, 'rateLimiter'>): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const key = c.var.auth.apiKey
    if (!key || !deps.rateLimiter.options.enabled) return next()
    const r = await deps.rateLimiter.store.take(`apikey:${key.id}`, key.rateLimitPerMinute, 60)
    c.header('RateLimit-Limit', String(key.rateLimitPerMinute))
    c.header('RateLimit-Remaining', String(Math.max(0, r.remaining)))
    if (!r.allowed) {
      c.header('Retry-After', String(r.retryAfter))
      throw new AppError(
        429,
        'RATE_LIMITED',
        `Límite de la API key alcanzado (${key.rateLimitPerMinute}/min). Intenta en ${r.retryAfter} s`,
        { retryAfter: r.retryAfter },
      )
    }
    return next()
  }
}
