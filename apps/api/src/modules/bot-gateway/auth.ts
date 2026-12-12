import { createHash, timingSafeEqual } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { tenants } from '../../db/schema'
import { AppError, errors } from '../../lib/errors'
import { type TurnScope, turnExpired, verifyTurnToken } from '../messaging/turn-token'
import { READ_ONLY_BOT_PATHS } from './route-manifest'

/*
 * Autenticación M2M del bot-gateway (`/internal/bot/*`, docs/api/ai-service.md parte B):
 *  - SOLO `Authorization: Bearer <API_SERVICE_KEY>` (el servicio de IA, por la red privada) +
 *    `X-Tenant-Id` obligatorio, validado contra `tenants`.
 *  - Las API keys de inmobiliaria NO valen aquí:
 *    la pasarela devuelve datos sin la redacción por rol ni el contrato de respuesta de `/v1`,
 *    así que una clave `read` vería en claro lo que en `/v1` le llega enmascarado. Una clave de
 *    tenant recibe el MISMO 401 genérico que una credencial inexistente o un tenant que no
 *    existe: la respuesta no revela nada a quien no tiene la clave de servicio.
 *  - `X-Bot-Turn` (firmado por la API en `/agent/run` o en el chat de prueba del monitor): acota
 *    lead y conversación. OBLIGATORIO en toda ruta que actúa sobre un lead (SEC-27,
 *    `requireTurn`/`assertTurnLead`): aunque se filtre la clave de servicio, sin un turno firmado
 *    con `APP_ENCRYPTION_KEY` (que la IA no tiene) no se lee ni se escribe ningún lead. Solo el
 *    catálogo, la ficha de una propiedad, la información pública del tenant y los cupos libres
 *    van sin turno (lista blanca en `route-manifest.ts`).
 *  - Rate limit por tenant (BOT_GATEWAY_RATE_LIMIT por ventana).
 * El `tenant_id` del cuerpo/consulta se valida en cada ruta contra el de la credencial.
 */

export interface BotAuth {
  tenantId: string
  kind: 'service'
  /**
   * Alcance del turno del asistente (`X-Bot-Turn`, firmado por la API en `/agent/run`). Con él,
   * toda lectura/escritura sobre leads queda acotada a ESE lead y conversación, y es obligatorio
   * para leer historial (`search-history`).
   */
  turn: TurnScope | null
}

export type BotEnv = { Variables: AppEnv['Variables'] & { bot: BotAuth } }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const invalidCredential = () => errors.unauthorized('Credencial inválida')

export function equalSecret(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

export function botAuth(
  deps: Pick<AppDeps, 'env' | 'data' | 'rateLimiter' | 'logger' | 'integrations'>,
): MiddlewareHandler<BotEnv> {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    // Mismo 401 para "sin credencial", "credencial inválida" y "API key de tenant": la clave se
    // comprueba ANTES de mirar cualquier otra cabecera.
    const serviceKey = deps.env.API_SERVICE_KEY
    if (!token || !serviceKey || !equalSecret(token, serviceKey)) throw invalidCredential()
    const headerTenant = c.req.header('x-tenant-id')?.trim() ?? ''
    if (!headerTenant) throw errors.validation('Falta la cabecera X-Tenant-Id')
    if (!UUID_RE.test(headerTenant)) throw errors.validation('X-Tenant-Id inválido')
    const [t] = await deps.data.withSystem((tx) =>
      tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, headerTenant)),
    )
    if (!t) throw invalidCredential()
    const auth: BotAuth = { tenantId: headerTenant, kind: 'service', turn: null }
    const turnHeader = c.req.header('x-bot-turn')?.trim() ?? ''
    if (turnHeader) {
      const turn = verifyTurnToken(
        deps.env.APP_ENCRYPTION_KEY,
        turnHeader,
        deps.integrations.clock.now(),
      )
      if (!turn) throw errors.unauthorized('Credencial del turno inválida o vencida')
      if (turn.tenantId !== auth.tenantId) {
        throw new AppError(403, 'TENANT_MISMATCH', 'El turno no es de este tenant')
      }
      auth.turn = turn
    }
    if (deps.rateLimiter.options.enabled) {
      const r = await deps.rateLimiter.store.take(
        `bot:${auth.tenantId}`,
        deps.env.BOT_GATEWAY_RATE_LIMIT,
        deps.rateLimiter.options.windowSeconds,
      )
      if (!r.allowed) {
        c.header('Retry-After', String(r.retryAfter))
        throw new AppError(429, 'RATE_LIMITED', 'Demasiadas solicitudes', {
          retryAfter: r.retryAfter,
        })
      }
    }
    c.set('bot', auth)
    await next()
  }
}

/**
 * Rutas de la pasarela que SOLO leen (sin efectos): siguen respondiendo con un turno vencido.
 * Salen de la lista blanca (`route-manifest.ts`): toda ruta declarada `write` (y cualquier
 * otra) cuenta como escritura.
 */
const READ_ONLY_ROUTES = READ_ONLY_BOT_PATHS

export const TURN_EXPIRED = 'TURN_EXPIRED'

/**
 * el `turn_token` lleva el plazo de la API (`deadline`). Pasado, la API ya abandonó el
 * turno (respondió la contingencia y escaló): una escritura tardía de la IA (cita, escalación,
 * cambio del lead) se rechaza con 409 `TURN_EXPIRED` ANTES de tocar nada.
 */
export function turnDeadline(deps: Pick<AppDeps, 'integrations'>): MiddlewareHandler<BotEnv> {
  return async (c, next) => {
    const turn = c.var.bot.turn
    const route = c.req.path.slice(c.req.path.lastIndexOf('/'))
    if (
      turn &&
      !(c.req.method === 'GET' || READ_ONLY_ROUTES.has(route)) &&
      turnExpired(turn, deps.integrations.clock.now())
    ) {
      throw new AppError(
        409,
        TURN_EXPIRED,
        'El turno del asistente ya venció: no se realizó ningún cambio',
      )
    }
    await next()
  }
}

/**
 * SEC-27: el turno es obligatorio en las rutas que actúan sobre un lead. Sin él, 403 genérico
 * (el mismo para cualquier ruta: no revela si el lead existe).
 */
export function requireTurn(auth: BotAuth): TurnScope {
  if (!auth.turn) throw errors.forbidden('Falta la credencial del turno')
  return auth.turn
}

/**
 * Exige el turno (SEC-27) y que el lead (por id o teléfono) y la conversación pedidos sean los
 * del turno: 404 genérico (igual que inexistente) para no revelar que el recurso existe.
 * Devuelve el alcance del turno para que la ruta use SU lead cuando el cuerpo no trae uno.
 */
export function assertTurnLead(
  auth: BotAuth,
  ids: { leadId?: string | null; phone?: string | null; conversationId?: string | null },
): TurnScope {
  const t = requireTurn(auth)
  if (
    (ids.leadId && ids.leadId !== t.leadId) ||
    (ids.phone && ids.phone !== t.phone) ||
    (ids.conversationId && ids.conversationId !== t.conversationId)
  ) {
    throw errors.notFound('Lead')
  }
  return t
}

/** El `tenant_id` del cuerpo/consulta debe coincidir con el de la credencial. */
export function assertTenant(auth: BotAuth, tenantId: string | undefined | null) {
  if (tenantId && tenantId !== auth.tenantId) {
    throw new AppError(403, 'TENANT_MISMATCH', 'Tenant mismatch')
  }
}
