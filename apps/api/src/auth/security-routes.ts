import {
  type AuthSessionItem,
  idParamSchema,
  ok,
  type SecurityOverview,
  securitySettingsUpdateSchema,
} from '@inmobiliaria/contracts'
import { and, desc, eq, gt, ne } from 'drizzle-orm'
import { Hono, type MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv } from '../context'
import { account, session, user } from '../db/schema'
import { withSystem } from '../db/tenant'
import { AppError, errors } from '../lib/errors'
import { requireAuth } from '../middleware/auth'
import { validate } from '../middleware/validate'
import { listUserEvents } from './auth-events'
import { parseDevice } from './device'
import { metaOf } from './flows'

/**
 * `/auth/security/*` — seguridad de la PROPIA cuenta (ASVS V7.4/V7.5, ISO 27001 A.5.17):
 * resumen, preferencia de avisos, sesiones activas (sin exponer tokens), cerrar sesiones y
 * actividad reciente. Solo con sesión (nunca con API key). Funciona aunque falte configurar la
 * 2FA obligatoria (está fuera de `/v1`).
 */
type Deps = Pick<AppDeps, 'auth' | 'dbs' | 'data' | 'logger' | 'rateLimiter' | 'env'>

const sessionOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.var.auth.apiKey) throw errors.forbidden('Esta operación requiere iniciar sesión')
  await next()
}

export function securityRoutes(deps: Deps) {
  const r = new Hono<AppEnv>()
  const sec = deps.auth.security
  const admin = deps.dbs.admin
  r.use(requireAuth(deps), sessionOnly)

  async function overview(userId: string, mfaRequired: boolean): Promise<SecurityOverview> {
    const [row] = await withSystem(
      admin,
      (tx) =>
        tx
          .select({
            twoFactorEnabled: user.twoFactorEnabled,
            notifyNewSignIn: user.notifyNewSignIn,
            emailVerified: user.emailVerified,
            passwordChangedAt: account.updatedAt,
          })
          .from(user)
          .leftJoin(account, and(eq(account.userId, user.id), eq(account.providerId, 'credential')))
          .where(eq(user.id, userId))
          .limit(1),
      { readOnly: true },
    )
    if (!row) throw errors.unauthorized()
    return {
      twoFactorEnabled: row.twoFactorEnabled,
      twoFactorRequired: mfaRequired,
      mfaPlatformMinimum: sec.mfaPlatformMinimum,
      notifyNewSignIn: row.notifyNewSignIn,
      emailVerified: row.emailVerified,
      passwordChangedAt: row.passwordChangedAt?.toISOString() ?? null,
    }
  }

  r.get('/', async (c) =>
    c.json(ok(await overview(c.var.auth.userId, c.var.auth.mfaRequired === true))),
  )

  r.patch('/', validate('json', securitySettingsUpdateSchema), async (c) => {
    const { notifyNewSignIn } = c.req.valid('json')
    await withSystem(admin, (tx) =>
      tx.update(user).set({ notifyNewSignIn }).where(eq(user.id, c.var.auth.userId)),
    )
    return c.json(ok(await overview(c.var.auth.userId, c.var.auth.mfaRequired === true)))
  })

  r.get('/sessions', async (c) => {
    const rows = await withSystem(
      admin,
      (tx) =>
        tx
          .select({
            id: session.id,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
            expiresAt: session.expiresAt,
            ipAddress: session.ipAddress,
            userAgent: session.userAgent,
          })
          .from(session)
          .where(and(eq(session.userId, c.var.auth.userId), gt(session.expiresAt, new Date())))
          .orderBy(desc(session.updatedAt))
          .limit(50),
      { readOnly: true },
    )
    const items: AuthSessionItem[] = rows.map((s) => ({
      id: s.id,
      current: s.id === c.var.auth.sessionId,
      createdAt: s.createdAt.toISOString(),
      lastActiveAt: s.updatedAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      ipAddress: s.ipAddress && s.ipAddress !== 'unknown' ? s.ipAddress : null,
      device: parseDevice(s.userAgent),
    }))
    return c.json(ok({ items }))
  })

  r.delete('/sessions/:id', validate('param', idParamSchema), async (c) => {
    const { id } = c.req.valid('param')
    if (id === c.var.auth.sessionId) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Para cerrar esta sesión usa "Cerrar sesión" en el menú de tu cuenta',
      )
    }
    const deleted = await withSystem(admin, (tx) =>
      tx
        .delete(session)
        .where(and(eq(session.id, id), eq(session.userId, c.var.auth.userId)))
        .returning({ id: session.id }),
    )
    // Sesión de otro usuario o inexistente: misma respuesta 404 (no revela nada).
    if (deleted.length === 0) throw errors.notFound('Sesión')
    await sec.record({
      type: 'session_revoked',
      success: true,
      userId: c.var.auth.userId,
      tenantId: c.var.auth.tenant.id,
      ...metaOf(c),
    })
    return c.json(ok({ id, revoked: true }))
  })

  r.post('/sessions/revoke-others', async (c) => {
    const deleted = await withSystem(admin, (tx) =>
      tx
        .delete(session)
        .where(and(eq(session.userId, c.var.auth.userId), ne(session.id, c.var.auth.sessionId)))
        .returning({ id: session.id }),
    )
    await sec.record({
      type: 'sessions_revoked',
      success: true,
      userId: c.var.auth.userId,
      tenantId: c.var.auth.tenant.id,
      ...metaOf(c),
      reason: `${deleted.length}`,
    })
    return c.json(ok({ revoked: deleted.length }))
  })

  r.get('/events', async (c) =>
    c.json(ok({ items: await listUserEvents(admin, c.var.auth.userId) })),
  )

  return r
}
