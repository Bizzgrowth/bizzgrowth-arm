import {
  checkPlanLimit,
  checkPlanQuota,
  getPlan,
  type PlanLimitDetails,
  type Subscription,
} from '@inmobiliaria/contracts'
import { count, eq, sql } from 'drizzle-orm'
import type { MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import {
  documents,
  escalationAttachments,
  properties,
  propertyMedia,
  subscriptions,
} from '../../db/schema'
import { AppError, errors } from '../../lib/errors'
import { type Scope, scopeOf } from '../../lib/scope'
import { stripeConfigured } from './stripe'

/*
 * LÍMITES DEL PLAN QUE BLOQUEAN: crear propiedades, leads o usuarios,
 * subir archivos y usar la IA del panel se rechaza con 402 `PLAN_LIMIT` cuando
 *  - la suscripción no está activa (Stripe configurado y sin pago vigente: `reason: subscription`), o
 *  - se alcanzó el máximo del plan (`reason: limit`; leads/mes y usuarios ya lo hacían, ahora
 *    también propiedades, almacenamiento y peticiones de IA por día).
 * Solo lo ve quien SÍ tiene permiso para la acción (la autorización va antes: 403/404).
 * Las lecturas de suscripción y de uso van con `withSystem` filtrando SIEMPRE por el tenant de
 * la sesión (la suscripción es solo legible por admin en RLS, pero el bloqueo aplica a todos).
 */

export type GuardDeps = Pick<AppDeps, 'env' | 'data'>

/**
 * Interruptor ÚNICO de los límites de plan (`PLAN_LIMITS_ENABLED`, por defecto false: alianza,
 * sin planes). Apagado, todo lo de este archivo es no-op (nunca 402 de plan) y el modo sin planes no marca
 * leads fuera de plan ni avisa. Rate limit y tamaños por archivo no dependen de esto.
 */
export function planLimitsEnabled(env: Pick<AppDeps['env'], 'PLAN_LIMITS_ENABLED'>): boolean {
  return env.PLAN_LIMITS_ENABLED === true
}

/** Estados que permiten seguir creando recursos (past_due: gracia mientras Stripe reintenta). */
export const ACTIVE_SUBSCRIPTION_STATUSES: readonly Subscription['status'][] = [
  'active',
  'trialing',
  'past_due',
]

/** Motivo del bloqueo por suscripción (o null si se puede crear). */
export function subscriptionBlockReason(
  env: GuardDeps['env'],
  sub: Pick<Subscription, 'status'> | null,
): string | null {
  if (!planLimitsEnabled(env) || !stripeConfigured(env)) return null
  if (!sub) return 'Activa tu suscripción para seguir creando propiedades, leads y usuarios.'
  if (ACTIVE_SUBSCRIPTION_STATUSES.includes(sub.status)) return null
  if (sub.status === 'canceled') return 'Tu suscripción fue cancelada. Reactívala para continuar.'
  if (sub.status === 'unpaid')
    return 'Tu suscripción tiene pagos pendientes. Actualiza tu medio de pago.'
  return 'Tu suscripción no está activa. Completa el pago para continuar.'
}

async function subscriptionStatus(deps: GuardDeps, tenantId: string) {
  if (!stripeConfigured(deps.env)) return null
  const [row] = await deps.data.withSystem((tx) =>
    tx
      .select({ status: subscriptions.status })
      .from(subscriptions)
      .where(eq(subscriptions.tenantId, tenantId))
      .limit(1),
  )
  return row ? { status: row.status as Subscription['status'] } : null
}

function planLimitError(message: string, details: PlanLimitDetails) {
  return errors.planLimit(message, details)
}

/** 402 si la suscripción no permite crear (Stripe configurado y sin pago vigente). */
export async function assertSubscriptionActive(
  deps: GuardDeps,
  scope: Scope,
  resource: PlanLimitDetails['resource'],
  current = 0,
): Promise<void> {
  if (!planLimitsEnabled(deps.env) || !stripeConfigured(deps.env)) return
  const reason = subscriptionBlockReason(
    deps.env,
    await subscriptionStatus(deps, scope.auth.tenant.id),
  )
  if (reason) {
    throw planLimitError(reason, { resource, current, limit: current, reason: 'subscription' })
  }
}

/** 402 si el plan no admite un recurso más (`current` = cuántos hay ya). */
export function assertBelowLimit(
  scope: Scope,
  resource: 'properties' | 'users' | 'leadsPerMonth',
  current: number,
): void {
  const check = checkPlanLimit(scope.auth.tenant.plan, resource, current)
  if (!check.allowed) {
    throw planLimitError(check.message ?? 'Límite del plan alcanzado', {
      resource,
      current,
      limit: check.limit ?? current,
    })
  }
}

/** Bytes guardados por el tenant (multimedia procesada o en proceso, documentos y adjuntos). */
export async function storageUsage(deps: Pick<AppDeps, 'data'>, tenantId: string) {
  const [row] = await deps.data.withSystem((tx) =>
    tx.execute<{ total: string | number | null }>(sql`
      select
        coalesce((select sum(coalesce(${propertyMedia.outputBytes}, ${propertyMedia.sizeBytes}))
                  from ${propertyMedia} where ${propertyMedia.tenantId} = ${tenantId}), 0)
      + coalesce((select sum(${documents.fileSize}) from ${documents}
                  where ${documents.tenantId} = ${tenantId}), 0)
      + coalesce((select sum(${escalationAttachments.sizeBytes}) from ${escalationAttachments}
                  where ${escalationAttachments.tenantId} = ${tenantId}), 0) as total`),
  )
  return Number(row?.total ?? 0)
}

/** 402 si el archivo no cabe en el almacenamiento del plan (o la suscripción no está activa). */
export async function assertStorageQuota(
  deps: GuardDeps,
  scope: Scope,
  adding: number,
): Promise<void> {
  if (!planLimitsEnabled(deps.env)) return
  const used = await storageUsage(deps, scope.auth.tenant.id)
  await assertSubscriptionActive(deps, scope, 'storageBytes', used)
  const check = checkPlanQuota(scope.auth.tenant.plan, 'storageBytes', used, adding)
  if (!check.allowed) {
    throw planLimitError(check.message ?? 'Sin espacio en tu plan', {
      resource: 'storageBytes',
      current: used,
      limit: check.limit ?? used,
    })
  }
}

/**
 * Consume una petición de IA del panel (extracción, chat del dashboard, prompt del asistente,
 * chat de prueba del monitor). Contador diario por tenant en la base (`consume_tenant_quota`):
 * vale con varias réplicas y no se puede reiniciar desde la aplicación. 402 al agotarse.
 */
export async function consumeAiQuota(deps: GuardDeps, scope: Scope): Promise<void> {
  if (!planLimitsEnabled(deps.env)) return
  await assertSubscriptionActive(deps, scope, 'aiRequestsPerDay')
  const limit = getPlan(scope.auth.tenant.plan).limits.aiRequestsPerDay
  const n = await scope.db.run(async (tx) => {
    const rows = await tx.execute<{ n: number }>(
      sql`select public.consume_tenant_quota('ai_requests', ${limit}) as n`,
    )
    return Number(rows[0]?.n ?? -1)
  })
  if (n < 0) {
    throw new AppError(
      402,
      'PLAN_LIMIT',
      `Alcanzaste el límite diario de consultas de IA de tu plan (${limit}). Vuelve mañana o actualiza tu plan.`,
      {
        resource: 'aiRequestsPerDay',
        current: limit ?? 0,
        limit: limit ?? 0,
        reason: 'limit',
      } satisfies PlanLimitDetails,
    )
  }
}

/** Peticiones de IA consumidas hoy (UTC) por el tenant. */
export async function aiUsageToday(deps: Pick<AppDeps, 'data'>, tenantId: string) {
  const [row] = await deps.data.withSystem((tx) =>
    tx.execute<{ n: number | null }>(sql`
      select count as n from public.tenant_usage
      where tenant_id = ${tenantId} and metric = 'ai_requests'
        and period = (now() at time zone 'UTC')::date`),
  )
  return Number(row?.n ?? 0)
}

/**
 * Middleware para rutas de ALTA: 402 si la suscripción no está activa y, para propiedades, si
 * el plan no admite una más (leads/mes y usuarios se cuentan dentro del servicio, con bloqueo).
 */
export function planGuard(
  deps: GuardDeps,
  resource: 'properties' | 'users' | 'leadsPerMonth',
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!planLimitsEnabled(deps.env)) return next()
    await assertPlanAllows(deps, scopeOf(c), resource)
    await next()
  }
}

/** Lo que valida `planGuard`, para quien crea sin pasar por una ruta (el copiloto). */
export async function assertPlanAllows(
  deps: GuardDeps,
  scope: Scope,
  resource: 'properties' | 'users' | 'leadsPerMonth',
): Promise<void> {
  if (!planLimitsEnabled(deps.env)) return
  let current = 0
  if (resource === 'properties') {
    current = await scope.db.read(async (tx) => {
      const [row] = await tx.select({ n: count() }).from(properties)
      return row?.n ?? 0
    })
    assertBelowLimit(scope, 'properties', current)
  }
  await assertSubscriptionActive(deps, scope, resource, current)
}

/** Middleware: consume una petición de IA del panel (402 al agotar la cuota del día). */
export function aiQuota(deps: GuardDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await consumeAiQuota(deps, scopeOf(c))
    await next()
  }
}
