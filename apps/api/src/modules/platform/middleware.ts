import { isIP } from 'node:net'
import {
  type PlatformPermission,
  type PlatformRole,
  platformRoleHasPermission,
  platformRoutePermission,
  routePolicyKey,
} from '@inmobiliaria/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import type { MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { platformAdmins } from '../../db/schema'
import { auditSystem } from '../../lib/audit'
import { AppError, errors } from '../../lib/errors'
import { resolveEndpoint } from '../../middleware/authorize'

/*
 * ACCESO A LA CONSOLA DE PLATAFORMA (`/platform/*`). Orden:
 *  1. `requirePlatformAdmin`: sesión de Better Auth (cookie) de un usuario con fila VIGENTE en
 *     `platform_admins`. Cualquier otro actor recibe el 404 genérico, idéntico al de una ruta
 *     inexistente: anónimo, usuario de inmobiliaria (de cualquier rol), API key o Bearer.
 *     Los intentos de usuarios autenticados quedan en `audit_log` (`access.denied`).
 *  2. 2FA obligatoria: superadministrador sin verificación en dos pasos → 403
 *     `MFA_SETUP_REQUIRED` (solo lo ve quien ya ES superadministrador).
 *  3. Escrituras: el `Origin` debe ser uno permitido (CSRF, además de SameSite=Lax).
 *  4. `authorizePlatformRoute`: la ruta resuelta debe estar en `PLATFORM_ROUTE_POLICIES` y el
 *     rol de plataforma tener su permiso (deny by default → 404).
 */

export interface PlatformActor {
  userId: string
  email: string
  fullName: string
  role: PlatformRole
  sessionId: string
}

declare module 'hono' {
  interface ContextVariableMap {
    /** Superadministrador autenticado (solo en `/platform/*`). */
    platform: PlatformActor
    /** Permiso declarado de la ruta de plataforma. */
    platformPermission: PlatformPermission
  }
}

type Deps = Pick<AppDeps, 'auth' | 'data' | 'logger' | 'env'>

const DENIED_WINDOW_MS = 60_000
const MAX_TRACKED = 10_000

/** Superadministrador vigente (o null). Lectura de sistema (app_admin solo puede LEER la tabla). */
export async function findPlatformAdmin(
  deps: Pick<AppDeps, 'data'>,
  userId: string,
): Promise<{ role: PlatformRole } | null> {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ role: platformAdmins.role })
        .from(platformAdmins)
        .where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.revokedAt)))
        .limit(1),
    { readOnly: true },
  )
  return row ? { role: row.role as PlatformRole } : null
}

export function requirePlatformAdmin(deps: Deps): MiddlewareHandler<AppEnv> {
  const lastDenied = new Map<string, number>()
  const trusted = new Set(
    [deps.env.PUBLIC_APP_URL, ...deps.env.BETTER_AUTH_TRUSTED_ORIGINS].map((o) =>
      o.replace(/\/+$/, ''),
    ),
  )

  /** Deja constancia (sin esperar, con antiinundación) del intento de un usuario autenticado. */
  function auditDenied(userId: string, tenantId: string | null, route: string, ip: string) {
    const key = `${userId}|${route}`
    const now = Date.now()
    const prev = lastDenied.get(key)
    if (prev !== undefined && now - prev < DENIED_WINDOW_MS) return
    if (lastDenied.size >= MAX_TRACKED) lastDenied.clear()
    lastDenied.set(key, now)
    void deps.data
      .withSystem((tx) =>
        auditSystem(tx, {
          tenantId,
          actorUserId: userId,
          actorType: 'user',
          action: 'access.denied',
          entity: 'route',
          entityId: route,
          diff: { status: 404, surface: 'platform' },
          ip: isIP(ip) ? ip : null,
        }),
      )
      .catch((err: unknown) =>
        deps.logger.warn({ err }, 'no se pudo auditar el acceso denegado a la plataforma'),
      )
  }

  return async (c, next) => {
    // Sin API keys ni tokens: para ellos esta superficie no existe.
    if (c.req.header('authorization')) throw errors.notFound()
    let session: Awaited<ReturnType<typeof deps.auth.api.getSession>>
    try {
      session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    } catch {
      throw errors.notFound()
    }
    if (!session) throw errors.notFound()
    const admin = await findPlatformAdmin(deps, session.user.id)
    if (!admin) {
      auditDenied(
        session.user.id,
        session.tenant.id,
        `${c.req.method} ${c.req.path.slice(0, 120)}`,
        c.var.clientIp,
      )
      throw errors.notFound()
    }
    if (session.user.twoFactorEnabled !== true) {
      throw new AppError(
        403,
        'MFA_SETUP_REQUIRED',
        'La consola de plataforma exige la verificación en dos pasos. Actívala en Mi cuenta › Seguridad para continuar',
      )
    }
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.method !== 'OPTIONS') {
      const origin = c.req.header('origin')
      const site = c.req.header('sec-fetch-site')
      if (!origin || !trusted.has(origin.replace(/\/+$/, '')) || site === 'cross-site') {
        throw errors.forbidden('Origen no permitido en la consola de plataforma')
      }
    }
    c.set('platform', {
      userId: session.user.id,
      email: session.user.email,
      fullName: session.user.name,
      role: admin.role,
      sessionId: session.session.id,
    })
    await next()
  }
}

/** Permiso de la ruta resuelta (`PLATFORM_ROUTE_POLICIES`); sin entrada o sin permiso → 404. */
export function authorizePlatformRoute(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const endpoint = resolveEndpoint(c)
    if (!endpoint) throw errors.notFound()
    const permission = platformRoutePermission(endpoint.method, endpoint.pattern)
    if (!permission) {
      c.var.log.error(
        { route: routePolicyKey(endpoint.method, endpoint.pattern) },
        'ruta de plataforma sin permiso',
      )
      throw errors.notFound()
    }
    if (!platformRoleHasPermission(c.var.platform.role, permission)) throw errors.notFound()
    c.set('platformPermission', permission)
    await next()
  }
}
