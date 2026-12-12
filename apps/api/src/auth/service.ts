import {
  AUTOMATION_TYPES,
  DEFAULT_AUTOMATIONS,
  type Me,
  normalizePhone,
  publicSettingsSchema,
  type RegisterTenantInput,
  type RegisterTenantResult,
  ROLE_PERMISSIONS,
  slugify,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import { createEmailVerificationToken } from 'better-auth/api'
import { eq, like, or } from 'drizzle-orm'
import type { AppDeps, AuthContext } from '../context'
import { RegistrationError, registerTenantWithAdmin } from '../db/ops/register-tenant'
import { tenants, user } from '../db/schema'
import { withSystem } from '../db/tenant'
import { AppError, errors } from '../lib/errors'
import { burnPasswordCheck, hashPassword } from '../lib/password'
import { AUTH_BASE_PATH, authBaseUrl, EMAIL_VERIFICATION_TTL_SECONDS } from './better-auth'
import { enforceCaptcha } from './captcha'
import { passwordErrorCode } from './password-policy'
import { loadProfile } from './profile'

type Deps = Pick<AppDeps, 'dbs' | 'auth' | 'logger' | 'env' | 'rateLimiter'>

/** Primer slug libre: `base`, `base-2`, `base-3`… (con sufijo aleatorio si hay muchos). */
export async function uniqueSlug(deps: Deps, name: string): Promise<string> {
  const base = slugify(name)
  const taken = await withSystem(
    deps.dbs.admin,
    async (tx) =>
      (
        await tx
          .select({ slug: tenants.slug })
          .from(tenants)
          .where(or(eq(tenants.slug, base), like(tenants.slug, `${base}-%`)))
      ).map((r) => r.slug),
    { readOnly: true },
  )
  const set = new Set(taken)
  if (!set.has(base)) return base
  for (let i = 2; i <= 50; i++) {
    const candidate = `${base}-${i}`.slice(0, 63)
    if (!set.has(candidate)) return candidate
  }
  return `${base.slice(0, 50)}-${crypto.randomUUID().slice(0, 8)}`
}

async function emailExists(deps: Deps, email: string): Promise<boolean> {
  const [row] = await withSystem(
    deps.dbs.admin,
    (tx) => tx.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1),
    { readOnly: true },
  )
  return Boolean(row)
}

export interface RegisterRequest {
  headers: Headers
  clientIp: string
  userAgent: string | null
}

/**
 * Registro de inmobiliaria + admin (atómico, `app_admin`). Controles (ASVS V6.2, V2.4, V11):
 *  - Campo trampa (`website`) y reto anti-bots opcional (Turnstile/hCaptcha) + límite por IP.
 *  - Política de contraseña del servidor (12+, comunes/filtradas, datos personales).
 *  - Con confirmación de correo (AUTH_REQUIRE_EMAIL_VERIFICATION + SMTP): NO abre sesión;
 *    envía el enlace de confirmación y responde IGUAL exista o no el correo (si existe, avisa
 *    al dueño por correo). Sin confirmación: abre sesión como antes y el correo repetido → 409.
 * Crea además las automatizaciones por defecto y el canal de WhatsApp por defecto
 * (Evolution, desconectado).
 */
export async function registerTenant(
  deps: Deps,
  input: RegisterTenantInput,
  req: RegisterRequest,
): Promise<{ result: RegisterTenantResult; setCookies: string[] }> {
  const sec = deps.auth.security
  const log = deps.logger.child({ module: 'auth' })
  const verify = sec.emailVerificationRequired
  const accepted: RegisterTenantResult = {
    tenantId: null,
    tenantSlug: null,
    userId: null,
    verificationRequired: true,
  }

  if (input.website?.trim()) {
    log.warn({ ip: req.clientIp }, 'registro descartado: campo trampa con contenido')
    await burnPasswordCheck(input.password)
    if (verify) return { result: accepted, setCookies: [] }
    throw errors.validation('No se pudo completar el registro')
  }
  await enforceCaptcha(deps, { token: input.captchaToken, ip: req.clientIp, action: 'register' })
  const check = sec.checkNewPassword(input.password, {
    email: input.email,
    name: input.fullName,
    tenantName: input.tenantName,
  })
  if (!check.ok) {
    throw new AppError(400, passwordErrorCode(check.issue), check.message, [
      { path: ['password'], message: check.message },
    ])
  }
  if (await emailExists(deps, input.email)) {
    if (verify) {
      sec.notifyExistingAccount(input.email)
      await burnPasswordCheck(input.password)
      return { result: accepted, setCookies: [] }
    }
    throw new AppError(409, 'USER_ALREADY_EXISTS', 'Ya existe una cuenta con ese correo')
  }
  const phone = input.phone ? (normalizePhone(input.phone) ?? input.phone.trim()) : null
  const passwordHash = await hashPassword(input.password)
  const settings = tenantSettingsSchema.parse({})
  const publicSettings = publicSettingsSchema.parse({
    whatsapp_contact: phone?.startsWith('+') ? phone : null,
  })
  const automations = AUTOMATION_TYPES.map((type) => ({
    type,
    enabled: DEFAULT_AUTOMATIONS[type].enabled,
    config: DEFAULT_AUTOMATIONS[type].config as Record<string, unknown>,
  }))

  let registered: { tenantId: string; userId: string; slug: string } | null = null
  for (let attempt = 0; attempt < 3 && !registered; attempt++) {
    const slug = await uniqueSlug(deps, input.tenantName)
    try {
      const r = await registerTenantWithAdmin(deps.dbs.admin, {
        tenant: {
          name: input.tenantName,
          slug,
          settings,
          publicSettings,
          plan: 'esencial',
        },
        admin: { email: input.email, fullName: input.fullName, phone, passwordHash },
        automations,
        whatsappChannel: { provider: 'evolution', name: 'WhatsApp principal' },
      })
      registered = { ...r, slug }
    } catch (err) {
      if (err instanceof RegistrationError) {
        if (err.code === 'slug_taken') continue // carrera con otro registro: otro intento
        if (err.code === 'email_taken') {
          if (verify) return { result: accepted, setCookies: [] }
          throw new AppError(409, 'USER_ALREADY_EXISTS', 'Ya existe una cuenta con ese correo')
        }
        throw errors.validation(err.message)
      }
      throw err
    }
  }
  if (!registered)
    throw errors.conflict('No se pudo reservar un identificador para la inmobiliaria')
  log.info({ tenantId: registered.tenantId }, 'tenant registrado')

  if (verify) {
    const token = await createEmailVerificationToken(
      deps.env.BETTER_AUTH_SECRET,
      input.email,
      undefined,
      EMAIL_VERIFICATION_TTL_SECONDS,
      { userId: registered.userId },
    )
    const link = new URL(`${authBaseUrl(deps.env)}${AUTH_BASE_PATH}/verify-email`)
    link.searchParams.set('token', token)
    link.searchParams.set('callbackURL', sec.urls.verified)
    sec.sendVerificationMail(input.email, input.fullName, link.toString())
    return { result: accepted, setCookies: [] }
  }

  // Sin confirmación: inicia sesión con Better Auth (misma ruta que el login → cookie firmada).
  const { headers } = await deps.auth.api.signInEmail({
    body: { email: input.email, password: input.password },
    headers: req.headers,
    returnHeaders: true,
  })
  await sec.onSignInSuccess(
    registered.userId,
    { ip: req.clientIp === 'unknown' ? null : req.clientIp, userAgent: req.userAgent },
    'password',
  )
  return {
    result: {
      tenantId: registered.tenantId,
      tenantSlug: registered.slug,
      userId: registered.userId,
      verificationRequired: false,
    },
    setCookies: headers.getSetCookie(),
  }
}

/** `GET /auth/me`: perfil, tenant, rol y permisos efectivos. */
export async function getMe(deps: Deps, auth: AuthContext): Promise<Me> {
  const [profile, authUser] = await Promise.all([
    loadProfile(deps.dbs.admin, auth.userId),
    withSystem(
      deps.dbs.admin,
      (tx) =>
        tx
          .select({ emailVerified: user.emailVerified })
          .from(user)
          .where(eq(user.id, auth.userId))
          .limit(1),
      { readOnly: true },
    ),
  ])
  if (!profile) throw errors.unauthorized()
  return {
    user: {
      id: profile.userId,
      email: profile.email,
      fullName: profile.fullName,
      phone: profile.phone,
      avatarUrl: profile.avatarUrl,
      emailVerified: authUser[0]?.emailVerified ?? false,
    },
    tenant: {
      id: profile.tenant.id,
      name: profile.tenant.name,
      slug: profile.tenant.slug,
      logoUrl: profile.tenant.logoUrl,
      plan: profile.tenant.plan,
      timezone: profile.tenant.timezone,
    },
    role: profile.role,
    permissions: [...ROLE_PERMISSIONS[profile.role]],
    session: { id: auth.sessionId, expiresAt: auth.sessionExpiresAt.toISOString() },
  }
}
