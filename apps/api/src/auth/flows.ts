import { and, eq, sql } from 'drizzle-orm'
import type { Context } from 'hono'
import type { AppDeps, AppEnv } from '../context'
import { verification } from '../db/schema'
import { withSystem } from '../db/tenant'
import { toAuthRequest } from './better-auth'
import type { RequestMeta } from './security'

/**
 * Envolturas de los endpoints de Better Auth en `/auth/*`: aquí viven los controles que
 * Better Auth no trae (o no como los exige ASVS/ISO 27001):
 *  - Inicio de sesión: bloqueo progresivo por cuenta e IP, mensaje genérico ÚNICO para
 *    correo inexistente / contraseña errónea / cuenta desactivada / sin confirmar, registro de
 *    intentos y aviso de dispositivo nuevo.
 *  - 2FA: alta/baja con registro y aviso por correo; política "obligatoria para
 *    administradores" (no se puede desactivar). La verificación de códigos (bloqueo por usuario
 *    e IP, anti-replay) vive en `two-factor-flow.ts`.
 *  - Restablecer: límite por correo (además del de IP) con respuesta idéntica.
 *  - Cambio de contraseña y cierre de sesión: registro y aviso.
 * Solo se exponen los endpoints de Better Auth de `ALLOWED_AUTH_ENDPOINTS`; el resto → 404.
 */

export type Deps = Pick<AppDeps, 'auth' | 'env' | 'rateLimiter'>

export const ALLOWED_AUTH_ENDPOINTS = new Set([
  'GET /get-session',
  'GET /ok',
  'POST /sign-in/email',
  'POST /sign-out',
  'POST /request-password-reset',
  'POST /reset-password',
  'POST /change-password',
  'GET /verify-email',
  'POST /send-verification-email',
  'POST /two-factor/enable',
  'POST /two-factor/disable',
  'POST /two-factor/get-totp-uri',
  'POST /two-factor/verify-totp',
  'POST /two-factor/verify-backup-code',
  'POST /two-factor/generate-backup-codes',
])

export const GENERIC_SIGN_IN_ERROR = {
  code: 'INVALID_EMAIL_OR_PASSWORD',
  message: 'Correo o contraseña incorrectos',
} as const

const RESET_REQUEST_OK = {
  status: true,
  message: 'If this email exists in our system, check your email for the reset link',
}

/** Peticiones de restablecimiento por correo en 15 min (además del límite por IP). */
export const RESET_REQUESTS_PER_EMAIL = 3

export function metaOf(c: Context<AppEnv>): RequestMeta {
  const ip = c.var.clientIp
  return { ip: ip && ip !== 'unknown' ? ip : null, userAgent: c.req.header('user-agent') ?? null }
}

export const forward = (deps: Deps, c: Context<AppEnv>) =>
  deps.auth.handler(toAuthRequest(c.req.raw, deps.env, c.var.clientIp))

export async function readJson(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  const data: unknown = await c.req.raw
    .clone()
    .json()
    .catch(() => null)
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : null
}

export async function jsonOf(res: Response): Promise<Record<string, unknown> | null> {
  const data: unknown = await res
    .clone()
    .json()
    .catch(() => null)
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : null
}

/** Copia las cookies de la respuesta original (si las hubiera) a una respuesta nueva. */
export function jsonResponse(
  body: unknown,
  status: number,
  from?: Response,
  extra?: Record<string, string>,
) {
  const headers = new Headers(extra)
  headers.set('Content-Type', 'application/json')
  for (const cookie of from?.headers.getSetCookie() ?? []) headers.append('Set-Cookie', cookie)
  return new Response(JSON.stringify(body), { status, headers })
}

export function waitText(seconds: number): string {
  if (seconds < 60) return `${seconds} segundos`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minuto${minutes === 1 ? '' : 's'}`
}

/** `POST /auth/sign-in/email` con bloqueo progresivo, error genérico y auditoría. */
export function signInFlow(deps: Deps) {
  return async (c: Context<AppEnv>) => {
    const sec = deps.auth.security
    const body = await readJson(c)
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!email || typeof body?.password !== 'string') return forward(deps, c)
    const meta = metaOf(c)
    // Sin IP conocida (pruebas sin socket) no se agrupa a todos en una cubeta "unknown".
    const ipForThrottle = meta.ip ?? `sin-ip:${email}`

    const lock = await sec.throttle.check(email, ipForThrottle)
    if (lock.locked) {
      await sec.record({ type: 'sign_in_locked', success: false, email, ...meta, reason: 'locked' })
      return jsonResponse(
        {
          code: 'TOO_MANY_ATTEMPTS',
          message: `Demasiados intentos fallidos. Por seguridad, espera ${waitText(lock.retryAfter)} o restablece tu contraseña.`,
          retryAfter: lock.retryAfter,
        },
        429,
        undefined,
        { 'Retry-After': String(lock.retryAfter) },
      )
    }

    const res = await forward(deps, c)
    if (res.ok) {
      const data = await jsonOf(res)
      const found = await sec.findUserByEmail(email)
      if (data?.twoFactorRedirect === true) {
        // Contraseña correcta: se olvidan los fallos; la sesión llega tras el código.
        await sec.throttle.reset(email)
        await sec.record({
          type: 'sign_in_mfa_challenge',
          success: true,
          userId: found?.id ?? null,
          email,
          ...meta,
        })
        return res
      }
      if (found) await sec.onSignInSuccess(found.id, meta, 'password')
      return res
    }
    const err = res.status === 401 || res.status === 403 ? await jsonOf(res) : null
    // Fallos de credenciales (401) y correo sin confirmar (403). Otros 403 (p. ej. Origin no
    // permitido, CSRF) se devuelven tal cual y no cuentan para el bloqueo.
    if (res.status === 401 || (res.status === 403 && err?.code === 'EMAIL_NOT_VERIFIED')) {
      const found = await sec.findUserByEmail(email)
      const reason = !found
        ? 'unknown_user'
        : err?.code === 'EMAIL_NOT_VERIFIED'
          ? 'email_not_verified'
          : err?.code === 'FAILED_TO_CREATE_SESSION'
            ? 'account_disabled'
            : 'bad_password'
      const failure = await sec.throttle.recordFailure(email, ipForThrottle)
      await sec.record({
        type: 'sign_in_failed',
        success: false,
        userId: found?.id ?? null,
        email,
        ...meta,
        reason,
      })
      if (failure.accountLockedNow) sec.notifyAccountLocked(email, failure.retryAfter)
      // Mismo estado, código y mensaje en todos los casos (sin enumeración de cuentas).
      return jsonResponse(GENERIC_SIGN_IN_ERROR, 401, res)
    }
    return res
  }
}

interface SessionSnapshot {
  userId: string
  role: string
  twoFactorEnabled: boolean
  /** La política (inmobiliaria + plataforma) le exige 2FA. */
  mfaRequired: boolean
}

export async function currentSession(
  deps: Deps,
  c: Context<AppEnv>,
): Promise<SessionSnapshot | null> {
  try {
    const s = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!s) return null
    return {
      userId: s.user.id,
      role: s.user.role,
      twoFactorEnabled: s.user.twoFactorEnabled === true,
      mfaRequired: s.session.mfaRequired === true,
    }
  } catch {
    return null
  }
}

export interface PendingChallenge {
  userId: string
  /** Identificador del reto en `auth.verification` (para anularlo). */
  identifier: string
}

/** Reto 2FA en curso (cookie `…two_factor` del login): su usuario y su identificador. */
export async function pendingTwoFactorChallenge(
  deps: Deps,
  c: Context<AppEnv>,
): Promise<PendingChallenge | null> {
  const cookies = c.req.header('cookie') ?? ''
  const match = /(?:^|;\s*)(?:__Host-)?inmo\.two_factor=([^;]+)/.exec(cookies)
  if (!match?.[1]) return null
  const identifier = decodeURIComponent(match[1]).split('.')[0]
  if (!identifier?.startsWith('2fa-')) return null
  const [row] = await withSystem(
    deps.auth.security.adminDb,
    (tx) =>
      tx
        .select({ value: verification.value })
        .from(verification)
        .where(and(eq(verification.identifier, identifier), sql`${verification.expiresAt} > now()`))
        .limit(1),
    { readOnly: true },
  )
  return row?.value ? { userId: row.value, identifier } : null
}

/** Alta/baja de 2FA y regeneración de códigos: política y registro. */
export function twoFactorManageFlow(deps: Deps) {
  return async (c: Context<AppEnv>) => {
    const sec = deps.auth.security
    const meta = metaOf(c)
    const before = await currentSession(deps, c)
    const action = c.req.path.split('/').at(-1)
    if (action === 'disable' && before?.mfaRequired) {
      return jsonResponse(
        {
          code: 'MFA_REQUIRED',
          message:
            'Tu inmobiliaria exige la verificación en dos pasos para tu rol: no se puede desactivar.',
        },
        403,
      )
    }
    const res = await forward(deps, c)
    if (res.ok && before) {
      if (action === 'disable') {
        await sec.record({ type: 'mfa_disabled', success: true, userId: before.userId, ...meta })
        sec.notifyTwoFactorChanged(before.userId, false)
      } else if (action === 'generate-backup-codes') {
        await sec.record({
          type: 'mfa_backup_codes_regenerated',
          success: true,
          userId: before.userId,
          ...meta,
        })
      }
    }
    return res
  }
}

/** `POST /auth/request-password-reset`: límite por correo con respuesta idéntica. */
export function requestResetFlow(deps: Deps) {
  return async (c: Context<AppEnv>) => {
    const sec = deps.auth.security
    const body = await readJson(c)
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!email) return forward(deps, c)
    const meta = metaOf(c)
    const allowed =
      !deps.rateLimiter.options.enabled ||
      (await deps.rateLimiter.store.take(`reset-email:${email}`, RESET_REQUESTS_PER_EMAIL, 900))
        .allowed
    const found = await sec.findUserByEmail(email)
    await sec.record({
      type: 'password_reset_requested',
      success: allowed,
      userId: found?.id ?? null,
      email,
      ...meta,
      reason: allowed ? (found ? null : 'unknown_user') : 'rate_limited',
    })
    if (!allowed) return jsonResponse(RESET_REQUEST_OK, 200)
    return forward(deps, c)
  }
}

/** `POST /auth/change-password`: registro y aviso por correo. */
export function changePasswordFlow(deps: Deps) {
  return async (c: Context<AppEnv>) => {
    const sec = deps.auth.security
    const before = await currentSession(deps, c)
    const res = await forward(deps, c)
    if (before) {
      const meta = metaOf(c)
      const err = res.ok ? null : await jsonOf(res)
      await sec.record({
        type: 'password_changed',
        success: res.ok,
        userId: before.userId,
        ...meta,
        reason: res.ok ? null : String(err?.code ?? res.status),
      })
      if (res.ok) sec.notifyPasswordChanged(before.userId, meta, false)
    }
    return res
  }
}

/** `POST /auth/sign-out`: registro del cierre. */
export function signOutFlow(deps: Deps) {
  return async (c: Context<AppEnv>) => {
    const before = await currentSession(deps, c)
    const res = await forward(deps, c)
    if (before && res.ok) {
      await deps.auth.security.record({
        type: 'sign_out',
        success: true,
        userId: before.userId,
        ...metaOf(c),
      })
    }
    return res
  }
}

/** Resto de endpoints permitidos de Better Auth; lo demás → 404. */
export function passthroughFlow(deps: Deps) {
  return async (c: Context<AppEnv>) => {
    const path = c.req.path.replace(/^.*?\/auth(?=\/)/, '')
    if (!ALLOWED_AUTH_ENDPOINTS.has(`${c.req.method} ${path}`)) return c.notFound()
    return forward(deps, c)
  }
}
