import type { AuthSession } from '@inmobiliaria/contracts'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { customSession, twoFactor as twoFactorPlugin } from 'better-auth/plugins'
import { eq } from 'drizzle-orm'
import { activePreviousAuthSecrets, type Env } from '../config/env'
import type { Db } from '../db/client'
import { account, session, twoFactor, user, verification } from '../db/schema'
import { withSystem } from '../db/tenant'
import type { EmailService } from '../integrations/email'
import { resetPasswordEmail } from '../integrations/email/templates'
import type { Logger } from '../lib/logger'
import {
  hashPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  verifyPassword,
} from '../lib/password'
import type { RateLimitStore } from '../middleware/rate-limit'
import { recordPendingLegalAcceptance, takeLegalAcceptance } from './legal-acceptance'
import type { LockoutStore } from './lockout-store'
import { passwordErrorCode } from './password-policy'
import { loadProfile } from './profile'
import { CLIENT_IP_HEADER, createAuthSecurity, requestMeta } from './security'
import {
  backupCodeStorage,
  hashBackupCode,
  hashedResetIdentifier,
  hashResetToken,
  upgradeLegacyBackupCode,
} from './two-factor'

export interface AuthDeps {
  env: Env
  adminDb: Db
  email: EmailService
  logger: Logger
  /**
   * Almacén compartido del limitador (Redis o `RATE_LIMIT_STORE=postgres`): el límite interno de
   * Better Auth usa el mismo (`customStorage.consume`) para valer entre réplicas.
   */
  rateLimitStore?: RateLimitStore
  /** Bloqueos por intentos (login y 2FA): Redis con respaldo en PostgreSQL. */
  lockouts?: LockoutStore
}

/** Base pública de Better Auth (sin `/auth`): la de la API (API_PUBLIC_URL). */
export function authBaseUrl(env: Env): string {
  return env.API_PUBLIC_URL.replace(/\/+$/, '')
}

export const AUTH_BASE_PATH = '/auth'

const ACCOUNT_DISABLED_MESSAGE = 'Tu usuario está desactivado. Contacta al administrador.'

/** Vigencia del enlace de confirmación de correo. */
export const EMAIL_VERIFICATION_TTL_SECONDS = 24 * 3600

/**
 * Better Auth 1.7 sobre las tablas `auth.*` (pool de `app_admin`, único rol con acceso).
 * Controles (ver docs/seguridad/CONTROLES.md):
 * - Contraseñas argon2id (`lib/password.ts`), política 12–128 + lista de comunes en los hooks
 *   de restablecer/cambiar (`password-policy.ts`). Registro público DESHABILITADO.
 * - Sesiones en PostgreSQL; cookie httpOnly, SameSite=Lax; en producción `Secure` y prefijo
 *   `__Host-` (sin Domain, Path=/). Inactividad AUTH_SESSION_DAYS y vida absoluta
 *   AUTH_SESSION_ABSOLUTE_DAYS (customSession). CSRF: Better Auth valida Origin contra
 *   `trustedOrigins` en las peticiones con cookie.
 * - Restablecer: token aleatorio de un solo uso guardado como SHA-256, vence en
 *   AUTH_RESET_TOKEN_MINUTES, invalida los anteriores, revoca todas las sesiones y avisa por
 *   correo. Respuesta idéntica y envío en segundo plano exista o no el correo.
 * - Confirmación de correo (si AUTH_REQUIRE_EMAIL_VERIFICATION y hay SMTP).
 * - Verificación en dos pasos TOTP (`twoFactor`): secreto cifrado, códigos de recuperación
 *   como HMAC (`two-factor.ts`), bloqueo tras 10 fallos.
 * - Usuario desactivado: no se crea sesión (databaseHooks) y el login responde el mismo error
 *   genérico (las rutas `/auth/*` normalizan la respuesta, ver `sign-in.ts`).
 * - IP del cliente: cabecera interna `x-inmo-client-ip` que fija la API (no la del cliente).
 */
export function createAuth({ env, adminDb, email, logger, rateLimitStore, lockouts }: AuthDeps) {
  const log = logger.child({ module: 'auth' })
  const security = createAuthSecurity({
    env,
    adminDb,
    email,
    logger,
    ...(lockouts ? { lockouts } : {}),
  })
  const production = env.NODE_ENV === 'production'
  const sessionMaxAgeMs = env.AUTH_SESSION_ABSOLUTE_DAYS * 86_400_000

  const instance = betterAuth({
    appName: 'Bizzgrowth ARM',
    // Con una ruta en la URL, Better Auth la usa TAL CUAL como base (no agrega basePath).
    baseURL: `${authBaseUrl(env)}${AUTH_BASE_PATH}`,
    basePath: AUTH_BASE_PATH,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.PUBLIC_APP_URL, ...env.BETTER_AUTH_TRUSTED_ORIGINS],
    telemetry: { enabled: false },
    database: drizzleAdapter(adminDb, {
      provider: 'pg',
      schema: { user, session, account, verification, twoFactor },
    }),
    advanced: {
      database: { generateId: 'uuid' },
      // Producción: `__Host-inmo.session_token` (Secure, Path=/, sin Domain). El prefijo
      // `__Secure-` automático se desactiva para poder usar `__Host-`.
      cookiePrefix: production ? '__Host-inmo' : 'inmo',
      useSecureCookies: false,
      defaultCookieAttributes: { sameSite: 'lax', httpOnly: true, path: '/', secure: production },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    session: {
      expiresIn: env.AUTH_SESSION_DAYS * 86_400,
      // Renovación (y por tanto el reloj de inactividad) con granularidad de 1 hora.
      updateAge: 3600,
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: security.emailVerificationRequired,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword },
      resetPasswordTokenExpiresIn: env.AUTH_RESET_TOKEN_MINUTES * 60,
      revokeSessionsOnPasswordReset: true,
      // En segundo plano: la respuesta no tarda más cuando la cuenta existe.
      sendResetPassword: async ({ user: u, token }) => {
        security.background('reset-email', async () => {
          const profile = await loadProfile(adminDb, u.id)
          const link = `${env.PUBLIC_APP_URL.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`
          const result = await email.send({
            to: u.email,
            ...resetPasswordEmail({
              name: profile?.fullName ?? u.name,
              link,
              expiresMinutes: env.AUTH_RESET_TOKEN_MINUTES,
            }),
          })
          if (!result.sent)
            log.warn({ userId: u.id, reason: result.reason }, 'correo de reset no enviado')
        })
      },
      onPasswordReset: async ({ user: u }, request) => {
        const meta = requestMeta(request)
        await security.throttle.reset(u.email)
        await security.markEmailVerified(u.id)
        const profile = await loadProfile(adminDb, u.id)
        // activación desde la invitación con términos y autorización aceptados.
        await recordPendingLegalAcceptance(
          adminDb,
          { id: u.id, tenantId: profile?.tenant.id ?? null },
          meta,
        )
        await security.record({
          type: 'password_reset',
          success: true,
          userId: u.id,
          tenantId: profile?.tenant.id ?? null,
          email: u.email,
          ...meta,
        })
        security.notifyPasswordChanged(u.id, meta, true)
      },
    },
    emailVerification: {
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: EMAIL_VERIFICATION_TTL_SECONDS,
      sendVerificationEmail: async ({ user: u, url }) => {
        // El destino tras confirmar es la página de la web (no la raíz de la API).
        const link = new URL(url)
        if (!link.searchParams.get('callbackURL')?.startsWith(env.PUBLIC_APP_URL)) {
          link.searchParams.set('callbackURL', security.urls.verified)
        }
        security.sendVerificationMail(u.email, u.name, link.toString())
      },
      afterEmailVerification: async (u, request) => {
        const meta = requestMeta(request)
        await security.record({
          type: 'email_verified',
          success: true,
          userId: u.id,
          email: u.email,
          ip: meta.ip,
          userAgent: meta.userAgent,
        })
        await security.onSignInSuccess(u.id, meta, 'email_link')
      },
    },
    rateLimit: {
      enabled: env.RATE_LIMIT_ENABLED,
      window: 60,
      max: 100,
      // Con almacén compartido (Redis o PostgreSQL), mismo token bucket que el limitador de la API.
      ...(rateLimitStore && rateLimitStore.kind !== 'memory'
        ? {
            customStorage: {
              consume: async (key: string, rule: { window: number; max: number }) => {
                const r = await rateLimitStore.take(`ba:${key}`, rule.max, rule.window)
                return { allowed: r.allowed, retryAfter: r.allowed ? null : r.retryAfter }
              },
            },
          }
        : { storage: 'memory' as const }),
      customRules: {
        '/sign-in/email': { window: 60, max: env.RATE_LIMIT_AUTH_MAX },
        '/request-password-reset': {
          window: 300,
          max: Math.max(3, Math.ceil(env.RATE_LIMIT_AUTH_MAX / 2)),
        },
        '/reset-password': { window: 60, max: env.RATE_LIMIT_AUTH_MAX },
        '/send-verification-email': { window: 300, max: 3 },
        '/change-password': { window: 60, max: env.RATE_LIMIT_AUTH_MAX },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = (ctx.body ?? {}) as Record<string, unknown>
        // Restablecer: el token llega en claro y se busca por su hash; política de contraseña
        // con los datos del dueño del token.
        if (ctx.path === '/reset-password' && typeof body.token === 'string') {
          const token = hashResetToken(body.token)
          const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
          const userId = await security.userIdForResetIdentifier(`reset-password:${token}`)
          const pwCtx = userId ? (await security.userContext(userId))?.password : undefined
          assertPasswordPolicy(security.checkNewPassword(newPassword, pwCtx))
          return { context: { body: { ...takeLegalAcceptance(body, userId), token } } }
        }
        if (ctx.path === '/change-password') {
          const current = await getSessionFromCtx(ctx)
          const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
          const pwCtx = current ? (await security.userContext(current.user.id))?.password : {}
          assertPasswordPolicy(security.checkNewPassword(newPassword, pwCtx))
          return
        }
        if (ctx.path === '/two-factor/verify-backup-code' && typeof body.code === 'string') {
          // Ventana de rotación del secreto: un código guardado con el anterior se re-guarda
          // con el actual y Better Auth lo acepta (y consume) como cualquier otro.
          const previous = activePreviousAuthSecrets(env, new Date())
          if (previous.length > 0) {
            const upgraded = await upgradeLegacyBackupCode(
              adminDb,
              env.BETTER_AUTH_SECRET,
              previous,
              body.code,
            )
            if (upgraded) log.info('código de recuperación del secreto anterior re-guardado')
          }
          return {
            context: { body: { ...body, code: hashBackupCode(env.BETTER_AUTH_SECRET, body.code) } },
          }
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // Defensa en profundidad: sin perfil activo no se crea sesión.
          before: async (s) => {
            const profile = await loadProfile(adminDb, s.userId)
            if (!profile?.isActive) return false
            return { data: s }
          },
        },
      },
      verification: {
        create: {
          // Tokens de restablecer/invitar: se guardan como hash y se invalidan los anteriores.
          before: async (v) => {
            const hashed = hashedResetIdentifier(v.identifier)
            if (!hashed) return
            await security.revokeOtherResetTokens(v.value, hashed)
            return { data: { ...v, identifier: hashed } }
          },
        },
      },
    },
    plugins: [
      twoFactorPlugin({
        issuer: 'Bizzgrowth ARM',
        twoFactorCookieMaxAge: 600,
        trustDeviceMaxAge: 30 * 86_400,
        backupCodeOptions: {
          amount: 10,
          length: 10,
          storeBackupCodes: backupCodeStorage(env.BETTER_AUTH_SECRET),
        },
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 900 },
      }),
      customSession(
        async ({ user: u, session: s }): Promise<AuthSession & { tenant: { plan: string } }> => {
          const profile = await loadProfile(adminDb, u.id)
          if (!profile?.isActive) {
            throw new APIError('UNAUTHORIZED', {
              code: 'ACCOUNT_DISABLED',
              message: ACCOUNT_DISABLED_MESSAGE,
            })
          }
          // Vida absoluta: aunque se use a diario, la sesión muere a los N días (ASVS 7.3.2).
          if (Date.now() - new Date(s.createdAt).getTime() > sessionMaxAgeMs) {
            await withSystem(adminDb, (tx) => tx.delete(session).where(eq(session.id, s.id)))
            throw new APIError('UNAUTHORIZED', {
              code: 'SESSION_EXPIRED',
              message: 'Tu sesión expiró. Inicia sesión de nuevo.',
            })
          }
          const twoFactorEnabled = (u as { twoFactorEnabled?: boolean }).twoFactorEnabled === true
          // Superadministradores de la plataforma: 2FA SIEMPRE obligatoria (además de la
          // política de su inmobiliaria); sin ella no entran ni al panel ni a la consola.
          const mfaRequired =
            profile.platformAdmin || security.mfaRequiredFor(profile.role, profile.tenant.mfaPolicy)
          return {
            user: {
              id: u.id,
              email: u.email,
              name: profile.fullName,
              image: profile.avatarUrl ?? u.image ?? null,
              role: profile.role,
              twoFactorEnabled,
              ...(profile.platformAdmin ? { platformAdmin: true } : {}),
            },
            session: {
              id: s.id,
              expiresAt: s.expiresAt,
              mfaSetupRequired: mfaRequired && !twoFactorEnabled,
              mfaRequired,
              // sin la aceptación vigente de términos y datos, la web pide aceptarlos.
              ...(profile.legalAcceptanceRequired ? { legalAcceptanceRequired: true } : {}),
            },
            tenant: {
              id: profile.tenant.id,
              name: profile.tenant.name,
              slug: profile.tenant.slug,
              logoUrl: profile.tenant.logoUrl,
              plan: profile.tenant.plan,
              timezone: profile.tenant.timezone,
              ...(profile.tenant.suspended ? { suspended: true } : {}),
              ...(profile.tenant.contactMissing ? { contactMissing: true } : {}),
            },
          }
        },
      ),
    ],
  })
  return Object.assign(instance, { security })
}

export type Auth = ReturnType<typeof createAuth>

function assertPasswordPolicy(
  check:
    | { ok: true }
    | { ok: false; issue: Parameters<typeof passwordErrorCode>[0]; message: string },
) {
  if (check.ok) return
  throw new APIError('BAD_REQUEST', {
    code: passwordErrorCode(check.issue),
    message: check.message,
  })
}

/**
 * Better Auth enruta según la ruta de su `baseURL` (p. ej. `/api/auth`), pero la API recibe
 * `/auth/*` (el proxy quita `/api`). Se reescribe la URL de la petición a la base pública y
 * se fija la cabecera interna con la IP real del cliente (la que calculó `clientIp`, que
 * respeta TRUST_PROXY); cualquier valor enviado por el cliente se sobrescribe.
 */
export function toAuthRequest(raw: Request, env: Env, clientIp = 'unknown'): Request {
  const incoming = new URL(raw.url)
  const rest = incoming.pathname.replace(/^\/auth/, '')
  const target = new URL(`${authBaseUrl(env)}${AUTH_BASE_PATH}${rest}${incoming.search}`)
  const hasBody = raw.method !== 'GET' && raw.method !== 'HEAD'
  const headers = new Headers(raw.headers)
  headers.set(CLIENT_IP_HEADER, clientIp)
  return new Request(target, {
    method: raw.method,
    headers,
    body: hasBody ? raw.body : null,
    signal: raw.signal,
    ...(hasBody ? { duplex: 'half' as const } : {}),
  })
}
