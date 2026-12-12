import { inArray } from 'drizzle-orm'
import type { Context } from 'hono'
import type { AppEnv } from '../context'
import { verification } from '../db/schema'
import { withSystem } from '../db/tenant'
import {
  currentSession,
  type Deps,
  forward,
  jsonOf,
  jsonResponse,
  metaOf,
  type PendingChallenge,
  pendingTwoFactorChallenge,
  readJson,
  waitText,
} from './flows'
import type { TwoFactorKind } from './two-factor-guard'

/*
 * `POST /auth/two-factor/verify-totp` y `/verify-backup-code` (paso 2 del login o activación de
 * la 2FA). Better Auth verifica el código; antes y después corre la protección
 * (`two-factor-guard.ts`): bloqueo creciente por usuario e IP, anti-replay del TOTP, anulación
 * del reto al bloquearse y registro en `auth.auth_event` (`mfa_failed`, `mfa_locked`).
 */

/** Los mismos cuerpos que Better Auth para un código incorrecto (un replay responde igual). */
const INVALID_CODE = { code: 'INVALID_CODE', message: 'Invalid code' } as const
/** Errores de Better Auth que significan "código incorrecto" (cuentan como fallo). */
const WRONG_CODE_ERRORS = new Set(['INVALID_CODE', 'INVALID_BACKUP_CODE'])

function lockedResponse(retryAfter: number) {
  return jsonResponse(
    {
      code: 'TOO_MANY_ATTEMPTS',
      message: `Demasiados códigos incorrectos. Por seguridad, espera ${waitText(retryAfter)} y vuelve a intentarlo.`,
      retryAfter,
    },
    429,
    undefined,
    { 'Retry-After': String(retryAfter) },
  )
}

/** Anula el reto del login: para seguir hay que volver a escribir la contraseña. */
async function invalidateChallenge(deps: Deps, pending: PendingChallenge | null) {
  if (!pending) return
  await withSystem(deps.auth.security.adminDb, (tx) =>
    tx
      .delete(verification)
      .where(
        inArray(verification.identifier, [
          pending.identifier,
          `2fa-attempts-${pending.identifier}`,
        ]),
      ),
  )
}

export function twoFactorVerifyFlow(deps: Deps) {
  return async (c: Context<AppEnv>) => {
    const sec = deps.auth.security
    const guard = sec.twoFactorGuard
    const meta = metaOf(c)
    const kind: TwoFactorKind = c.req.path.endsWith('backup-code') ? 'backup' : 'totp'
    const before = await currentSession(deps, c)
    const pending = before ? null : await pendingTwoFactorChallenge(deps, c)
    const userId = before?.userId ?? pending?.userId ?? null
    // Sin usuario (sin sesión ni reto válido) Better Auth responde el error de reto inválido.
    if (!userId) return forward(deps, c)
    const ip = meta.ip ?? `sin-ip:${userId}`
    const event = { userId, ...meta }

    /** Este fallo bloqueó al usuario o a la IP: se anula el reto, se registra y se avisa. */
    const lockStarted = async (retryAfter: number) => {
      await invalidateChallenge(deps, pending)
      await sec.record({
        type: 'mfa_locked',
        success: false,
        ...event,
        reason: `${kind}:lock_started`,
      })
      // Solo en el login (con sesión es el propio usuario activando su 2FA).
      if (!before) sec.notifyTwoFactorLocked(userId, meta)
      return lockedResponse(retryAfter)
    }

    const lockedFor = await guard.lockedFor(kind, userId, ip)
    if (lockedFor > 0) {
      await invalidateChallenge(deps, pending)
      await sec.record({ type: 'mfa_locked', success: false, ...event, reason: `${kind}:blocked` })
      return lockedResponse(lockedFor)
    }

    let claim: string | null = null
    if (kind === 'totp') {
      const body = await readJson(c)
      claim = await guard.claimTotp(userId, typeof body?.code === 'string' ? body.code : '')
      if (!claim) {
        // El mismo código ya se aceptó para este usuario: replay. Igual que un código incorrecto.
        const failure = await guard.fail(kind, userId, ip)
        await sec.record({ type: 'mfa_failed', success: false, ...event, reason: 'totp_replay' })
        return failure.lockedNow ? lockStarted(failure.retryAfter) : jsonResponse(INVALID_CODE, 401)
      }
    }

    const res = await forward(deps, c)
    if (res.ok) {
      await guard.succeed(userId)
      if (!before) {
        await sec.onSignInSuccess(userId, meta, 'mfa')
      } else if (!before.twoFactorEnabled) {
        await sec.record({ type: 'mfa_enabled', success: true, userId, ...meta })
        sec.notifyTwoFactorChanged(userId, true)
      }
      return res
    }

    if (claim) await guard.release(claim)
    await sec.record({
      type: 'mfa_failed',
      success: false,
      ...event,
      reason: kind === 'backup' ? 'backup_code' : 'totp',
    })
    const err = await jsonOf(res)
    if (typeof err?.code === 'string' && WRONG_CODE_ERRORS.has(err.code)) {
      const failure = await guard.fail(kind, userId, ip)
      if (failure.lockedNow) return lockStarted(failure.retryAfter)
    }
    return res
  }
}
