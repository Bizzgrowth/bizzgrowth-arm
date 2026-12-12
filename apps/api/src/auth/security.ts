import {
  type MfaPlatformMinimum,
  type MfaPolicy,
  mfaRequiredForRole,
  type PasswordContext,
  type UserRole,
} from '@inmobiliaria/contracts'
import { and, count, eq, like, ne, sql } from 'drizzle-orm'
import type { Env } from '../config/env'
import type { Db } from '../db/client'
import { knownDevice, user, verification } from '../db/schema'
import { withSystem } from '../db/tenant'
import type { EmailService } from '../integrations/email'
import type { Logger } from '../lib/logger'
import { type AuthEventInput, recordAuthEvent } from './auth-events'
import { deviceHash, parseDevice } from './device'
import {
  accountLockedMail,
  existingAccountMail,
  newSignInMail,
  passwordChangedMail,
  twoFactorChangedMail,
  twoFactorLockedMail,
  verifyEmailMail,
} from './emails'
import { createLockoutStore, type LockoutStore } from './lockout-store'
import { createLoginThrottle } from './login-throttle'
import { checkNewPassword } from './password-policy'
import { loadProfile } from './profile'
import { RESET_IDENTIFIER_PREFIX } from './two-factor'
import { createTwoFactorGuard, DEFAULT_TWO_FACTOR_GUARD } from './two-factor-guard'

export interface AuthSecurityDeps {
  env: Env
  adminDb: Db
  email: EmailService
  logger: Logger
  /** Almacén de bloqueos (Redis con respaldo en PostgreSQL). Sin él, solo PostgreSQL. */
  lockouts?: LockoutStore
}

/** Cabecera interna con la IP real del cliente (la fija la API; nunca la del navegador). */
export const CLIENT_IP_HEADER = 'x-inmo-client-ip'

export interface RequestMeta {
  ip: string | null
  userAgent: string | null
}

export function requestMeta(req: Request | undefined | null): RequestMeta {
  const ip = req?.headers.get(CLIENT_IP_HEADER) ?? null
  return {
    ip: ip && ip !== 'unknown' ? ip : null,
    userAgent: req?.headers.get('user-agent') ?? null,
  }
}

export interface AuthUserRow {
  id: string
  email: string
  name: string
  emailVerified: boolean
  twoFactorEnabled: boolean
  notifyNewSignIn: boolean
}

/**
 * Servicios de seguridad de la autenticación compartidos por la configuración de Better Auth
 * (hooks) y las rutas `/auth/*`: bloqueo progresivo, registro de eventos, avisos por correo,
 * dispositivos conocidos y política de contraseñas.
 *
 * Los correos y avisos se envían en segundo plano (`background`): la respuesta tarda lo mismo
 * exista o no la cuenta (sin enumeración por tiempo). `flush()` espera esas tareas (pruebas).
 */
export function createAuthSecurity({ env, adminDb, email, logger, lockouts }: AuthSecurityDeps) {
  const log = logger.child({ module: 'auth-security' })
  const appUrl = env.PUBLIC_APP_URL.replace(/\/+$/, '')
  const urls = {
    forgot: `${appUrl}/forgot-password`,
    security: `${appUrl}/mi-cuenta?tab=security`,
    verified: `${appUrl}/verify-email`,
    login: `${appUrl}/login`,
  }
  const lockoutStore = lockouts ?? createLockoutStore(adminDb)
  const throttle = createLoginThrottle(
    adminDb,
    {
      accountMax: env.AUTH_LOCKOUT_ACCOUNT_MAX,
      ipMax: env.AUTH_LOCKOUT_IP_MAX,
      baseLockSeconds: env.AUTH_LOCKOUT_BASE_SECONDS,
      maxLockSeconds: Math.max(env.AUTH_LOCKOUT_MAX_SECONDS, env.AUTH_LOCKOUT_BASE_SECONDS),
      windowSeconds: 900,
    },
    lockoutStore,
  )
  // fallos de códigos 2FA por usuario e IP, bloqueo creciente y anti-replay del TOTP.
  const twoFactorGuard = createTwoFactorGuard(lockoutStore, env.BETTER_AUTH_SECRET, {
    ...DEFAULT_TWO_FACTOR_GUARD,
    userMax: env.AUTH_MFA_LOCKOUT_USER_MAX,
    ipMax: env.AUTH_MFA_LOCKOUT_IP_MAX,
  })
  const pending = new Set<Promise<unknown>>()

  /** Ejecuta sin bloquear la respuesta; los errores van al log. */
  function background(label: string, task: () => Promise<unknown>): void {
    const p = task()
      .catch((err: unknown) => log.error({ err, task: label }, 'tarea de seguridad fallida'))
      .finally(() => pending.delete(p))
    pending.add(p)
  }

  async function flush(): Promise<void> {
    while (pending.size > 0) await Promise.allSettled([...pending])
  }

  const record = (input: AuthEventInput) => recordAuthEvent(adminDb, log, input)

  async function findUserByEmail(mail: string): Promise<AuthUserRow | null> {
    const [row] = await withSystem(
      adminDb,
      (tx) =>
        tx
          .select({
            id: user.id,
            email: user.email,
            name: user.name,
            emailVerified: user.emailVerified,
            twoFactorEnabled: user.twoFactorEnabled,
            notifyNewSignIn: user.notifyNewSignIn,
          })
          .from(user)
          .where(eq(user.email, mail.trim().toLowerCase()))
          .limit(1),
      { readOnly: true },
    )
    return row ?? null
  }

  async function findUserById(id: string): Promise<AuthUserRow | null> {
    const [row] = await withSystem(
      adminDb,
      (tx) =>
        tx
          .select({
            id: user.id,
            email: user.email,
            name: user.name,
            emailVerified: user.emailVerified,
            twoFactorEnabled: user.twoFactorEnabled,
            notifyNewSignIn: user.notifyNewSignIn,
          })
          .from(user)
          .where(eq(user.id, id))
          .limit(1),
      { readOnly: true },
    )
    return row ?? null
  }

  /** Datos para la política de contraseñas y los correos (perfil + tenant). */
  async function userContext(userId: string) {
    const [authUser, profile] = await Promise.all([
      findUserById(userId),
      loadProfile(adminDb, userId),
    ])
    if (!authUser) return null
    const password: PasswordContext = {
      email: authUser.email,
      name: profile?.fullName ?? authUser.name,
      tenantName: profile?.tenant.name ?? null,
    }
    return {
      user: authUser,
      name: profile?.fullName ?? authUser.name,
      role: profile?.role ?? null,
      tenantId: profile?.tenant.id ?? null,
      timezone: profile?.tenant.timezone ?? 'America/Bogota',
      password,
    }
  }

  /** Usuario dueño de un token de restablecimiento ya hasheado (`reset-password:h:…`). */
  async function userIdForResetIdentifier(identifier: string): Promise<string | null> {
    const [row] = await withSystem(
      adminDb,
      (tx) =>
        tx
          .select({ value: verification.value })
          .from(verification)
          .where(
            and(eq(verification.identifier, identifier), sql`${verification.expiresAt} > now()`),
          )
          .limit(1),
      { readOnly: true },
    )
    return row?.value ?? null
  }

  /** Invalida enlaces de restablecimiento/invitación anteriores del usuario (ASVS 6.4.x). */
  async function revokeOtherResetTokens(userId: string, keepIdentifier: string): Promise<void> {
    await withSystem(adminDb, (tx) =>
      tx
        .delete(verification)
        .where(
          and(
            eq(verification.value, userId),
            like(verification.identifier, `${RESET_IDENTIFIER_PREFIX}%`),
            ne(verification.identifier, keepIdentifier),
          ),
        ),
    )
  }

  /** Mínimo de la plataforma (`AUTH_REQUIRE_MFA_FOR_ADMINS`): la inmobiliaria no baja de ahí. */
  const mfaPlatformMinimum: MfaPlatformMinimum = env.AUTH_REQUIRE_MFA_FOR_ADMINS ? 'admins' : 'none'

  /**
   * Política de 2FA obligatoria: la de la inmobiliaria (`settings.mfa_required_for`)
   * con el mínimo de la plataforma. Misma regla en la API y la web (`mfaRequiredForRole`).
   */
  function mfaRequiredFor(role: UserRole | null | undefined, tenantPolicy: MfaPolicy): boolean {
    return mfaRequiredForRole(role, tenantPolicy, mfaPlatformMinimum)
  }

  /** Inicio de sesión completo (contraseña y, si aplica, 2FA): limpia fallos, registra y avisa. */
  async function onSignInSuccess(
    userId: string,
    meta: RequestMeta,
    via: 'password' | 'mfa' | 'email_link',
  ): Promise<void> {
    const ctx = await userContext(userId)
    if (!ctx) return
    await throttle.reset(ctx.user.email)
    await record({
      type: 'sign_in',
      success: true,
      userId,
      tenantId: ctx.tenantId,
      email: ctx.user.email,
      ip: meta.ip,
      userAgent: meta.userAgent,
      reason: via,
    })
    background('new-device', () => checkNewDevice(ctx, meta))
  }

  /** Aviso de nuevo dispositivo (no en el primer acceso de la cuenta). */
  async function checkNewDevice(
    ctx: NonNullable<Awaited<ReturnType<typeof userContext>>>,
    meta: RequestMeta,
  ): Promise<void> {
    const hash = deviceHash(ctx.user.id, meta.userAgent)
    const { inserted, total } = await withSystem(adminDb, async (tx) => {
      const rows = await tx
        .insert(knownDevice)
        .values({ userId: ctx.user.id, deviceHash: hash })
        .onConflictDoUpdate({
          target: [knownDevice.userId, knownDevice.deviceHash],
          set: { lastSeenAt: sql`now()` },
        })
        .returning({ inserted: sql<boolean>`(xmax = 0)` })
      const [c] = await tx
        .select({ n: count() })
        .from(knownDevice)
        .where(eq(knownDevice.userId, ctx.user.id))
      return { inserted: rows[0]?.inserted === true, total: c?.n ?? 0 }
    })
    if (!inserted || total <= 1 || !ctx.user.notifyNewSignIn) return
    const device = parseDevice(meta.userAgent)
    const result = await email.send({
      to: ctx.user.email,
      ...newSignInMail({
        name: ctx.name,
        device: device.label,
        ip: meta.ip,
        at: new Date(),
        timezone: ctx.timezone,
        securityUrl: urls.security,
      }),
    })
    await record({
      type: 'new_device_notified',
      success: result.sent,
      userId: ctx.user.id,
      tenantId: ctx.tenantId,
      email: ctx.user.email,
      ip: meta.ip,
      userAgent: meta.userAgent,
    })
  }

  /** Correo "bloqueamos el acceso" (solo si la cuenta existe; máximo uno por hora). */
  function notifyAccountLocked(mail: string, retryAfter: number): void {
    background('lock-notice', async () => {
      const found = await findUserByEmail(mail)
      if (!found) return
      if (!(await throttle.claimLockNotice(mail))) return
      const ctx = await userContext(found.id)
      await email.send({
        to: found.email,
        ...accountLockedMail({
          name: ctx?.name ?? found.name,
          minutes: Math.max(1, Math.ceil(retryAfter / 60)),
          forgotUrl: urls.forgot,
        }),
      })
    })
  }

  function notifyPasswordChanged(userId: string, meta: RequestMeta, reset: boolean): void {
    background('password-changed', async () => {
      const ctx = await userContext(userId)
      if (!ctx) return
      await email.send({
        to: ctx.user.email,
        ...passwordChangedMail({
          name: ctx.name,
          at: new Date(),
          timezone: ctx.timezone,
          ip: meta.ip,
          reset,
          forgotUrl: urls.forgot,
        }),
      })
    })
  }

  function notifyTwoFactorChanged(userId: string, enabled: boolean): void {
    background('two-factor-changed', async () => {
      const ctx = await userContext(userId)
      if (!ctx) return
      await email.send({
        to: ctx.user.email,
        ...twoFactorChangedMail({
          name: ctx.name,
          enabled,
          at: new Date(),
          timezone: ctx.timezone,
          securityUrl: urls.security,
        }),
      })
    })
  }

  /**
   * aviso de que la contraseña fue correcta pero el código 2FA falló hasta bloquearse (señal
   * de contraseña filtrada). Como mucho uno por hora por usuario.
   */
  function notifyTwoFactorLocked(userId: string, meta: RequestMeta): void {
    background('two-factor-locked', async () => {
      if (!(await lockoutStore.claim(`notice:2fa:${userId}`, 3600))) return
      const ctx = await userContext(userId)
      if (!ctx) return
      await email.send({
        to: ctx.user.email,
        ...twoFactorLockedMail({
          name: ctx.name,
          ip: meta.ip,
          at: new Date(),
          timezone: ctx.timezone,
          forgotUrl: urls.forgot,
        }),
      })
    })
  }

  function sendVerificationMail(to: string, name: string, link: string): void {
    background('verify-email', async () => {
      const result = await email.send({
        to,
        ...verifyEmailMail({ name, link, expiresHours: 24 }),
      })
      if (!result.sent) log.warn({ reason: result.reason }, 'correo de confirmación no enviado')
    })
  }

  /** Registro con un correo que ya tiene cuenta: se avisa al dueño (no se revela al visitante). */
  function notifyExistingAccount(mail: string): void {
    background('existing-account', async () => {
      const found = await findUserByEmail(mail)
      if (!found) return
      const ctx = await userContext(found.id)
      await email.send({
        to: found.email,
        ...existingAccountMail({
          name: ctx?.name ?? found.name,
          loginUrl: urls.login,
          forgotUrl: urls.forgot,
        }),
      })
    })
  }

  /** Marca el correo como verificado (el restablecimiento por correo prueba que es suyo). */
  async function markEmailVerified(userId: string): Promise<void> {
    await withSystem(adminDb, (tx) =>
      tx.update(user).set({ emailVerified: true }).where(eq(user.id, userId)),
    )
  }

  /** ¿Se exige confirmar el correo? Solo si está activado y hay SMTP para enviarlo. */
  const emailVerificationRequired = env.AUTH_REQUIRE_EMAIL_VERIFICATION && email.configured
  if (env.AUTH_REQUIRE_EMAIL_VERIFICATION && !email.configured) {
    log.warn('AUTH_REQUIRE_EMAIL_VERIFICATION activo pero SMTP no está configurado: no se exige')
  }

  return {
    adminDb,
    throttle,
    twoFactorGuard,
    urls,
    record,
    background,
    flush,
    findUserByEmail,
    findUserById,
    userContext,
    userIdForResetIdentifier,
    revokeOtherResetTokens,
    mfaRequiredFor,
    mfaPlatformMinimum,
    onSignInSuccess,
    notifyAccountLocked,
    notifyPasswordChanged,
    notifyTwoFactorChanged,
    notifyTwoFactorLocked,
    sendVerificationMail,
    notifyExistingAccount,
    markEmailVerified,
    checkNewPassword,
    emailVerificationRequired,
  }
}

export type AuthSecurity = ReturnType<typeof createAuthSecurity>
