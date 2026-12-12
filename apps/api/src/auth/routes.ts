import {
  type AuthPublicConfig,
  ok,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  registerTenantSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../context'
import { ipBucket } from '../lib/ip-bucket'
import { requireAuth } from '../middleware/auth'
import { validate } from '../middleware/validate'
import { captchaConfig, captchaRequired } from './captcha'
import {
  changePasswordFlow,
  passthroughFlow,
  requestResetFlow,
  signInFlow,
  signOutFlow,
  twoFactorManageFlow,
} from './flows'
import { securityRoutes } from './security-routes'
import { getMe, registerTenant } from './service'
import { twoFactorVerifyFlow } from './two-factor-flow'

/**
 * `/auth/*` (respuestas siempre `Cache-Control: no-store`, ver middleware/security-headers):
 *   GET  /auth/config           → configuración pública (reto anti-bots, verificación)
 *   POST /auth/register-tenant  → registro atómico (+ correo de confirmación o sesión). SOLO
 *                                 con AUTH_PUBLIC_REGISTRATION=true (pruebas); por defecto no
 *                                 se monta y responde el 404 genérico (sin registro público).
 *                                 El alta interna/seed usa `db/ops/register-tenant.ts`.
 *   GET  /auth/me               → perfil, tenant, rol, permisos
 *   /auth/security/*            → sesiones, actividad y preferencias de la propia cuenta
 *   *    /auth/**               → Better Auth, SOLO los endpoints de `ALLOWED_AUTH_ENDPOINTS`
 *                                 (login con bloqueo y error genérico, 2FA, reset…)
 */
export function authRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const authLimit = deps.rateLimiter.middleware('auth', deps.env.RATE_LIMIT_AUTH_MAX, (c) =>
    ipBucket(c.var.clientIp),
  )
  const captcha = captchaConfig(deps.env)
  const trusted = new Set(
    [deps.env.PUBLIC_APP_URL, ...deps.env.BETTER_AUTH_TRUSTED_ORIGINS].map((o) =>
      o.replace(/\/+$/, ''),
    ),
  )

  // CSRF (incluido "login CSRF"): toda escritura en /auth/* desde un navegador debe venir de
  // un origen permitido. Better Auth solo lo comprueba cuando hay cookie; aquí siempre.
  r.use(async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.method === 'OPTIONS') {
      return next()
    }
    const origin = c.req.header('origin')
    const site = c.req.header('sec-fetch-site')
    if ((origin && !trusted.has(origin)) || site === 'cross-site') {
      return c.json({ code: 'INVALID_ORIGIN', message: 'Origen no permitido' }, 403)
    }
    return next()
  })

  r.get('/config', (c) => {
    const config: AuthPublicConfig = {
      captcha: captcha ? { provider: captcha.provider, siteKey: captcha.siteKey } : null,
      captchaRequired: captchaRequired(deps.env),
      emailVerificationRequired: deps.auth.security.emailVerificationRequired,
      passwordMinLength: PASSWORD_MIN_LENGTH,
      passwordMaxLength: PASSWORD_MAX_LENGTH,
    }
    return c.json(ok(config))
  })

  // Sin registro público: la ruta solo existe si se enciende explícitamente; si no,
  // cae en el 404 genérico de la app (misma respuesta que cualquier ruta inexistente).
  if (deps.env.AUTH_PUBLIC_REGISTRATION) {
    r.post('/register-tenant', authLimit, validate('json', registerTenantSchema), async (c) => {
      const { result, setCookies } = await registerTenant(deps, c.req.valid('json'), {
        headers: c.req.raw.headers,
        clientIp: c.var.clientIp,
        userAgent: c.req.header('user-agent') ?? null,
      })
      for (const cookie of setCookies) c.header('Set-Cookie', cookie, { append: true })
      return c.json(ok(result), 201)
    })
  }

  r.get('/me', requireAuth(deps), async (c) => c.json(ok(await getMe(deps, c.var.auth))))

  r.route('/security', securityRoutes(deps))

  // Limitador propio (por IP) en los endpoints sensibles de Better Auth, además del suyo.
  r.on(
    'POST',
    [
      '/sign-in/*',
      '/request-password-reset',
      '/reset-password',
      '/send-verification-email',
      '/change-password',
      '/two-factor/*',
    ],
    authLimit,
  )

  r.post('/sign-in/email', signInFlow(deps))
  r.post('/sign-out', signOutFlow(deps))
  r.post('/request-password-reset', requestResetFlow(deps))
  r.post('/change-password', changePasswordFlow(deps))
  r.post('/two-factor/verify-totp', twoFactorVerifyFlow(deps))
  r.post('/two-factor/verify-backup-code', twoFactorVerifyFlow(deps))
  r.post('/two-factor/disable', twoFactorManageFlow(deps))
  r.post('/two-factor/generate-backup-codes', twoFactorManageFlow(deps))
  r.on(['GET', 'POST'], '/*', passthroughFlow(deps))

  return r
}
