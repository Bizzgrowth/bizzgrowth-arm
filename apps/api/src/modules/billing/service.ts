import {
  type BillingOverview,
  type CheckoutInput,
  getPlan,
  isCatalogPlan,
  PLAN_CATALOG,
  type Plan,
  type RedirectUrl,
  type Subscription,
  type SubscriptionStatus,
  type TenantPlan,
} from '@inmobiliaria/contracts'
import { and, count, eq, gte, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { leads, properties, subscriptions, tenants, users } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { isLead } from '../leads/review-sql'
import { iso } from '../properties/mappers'
import { aiUsageToday, planLimitsEnabled, storageUsage, subscriptionBlockReason } from './guard'
import { getStripe, priceIdFor, stripeConfigured } from './stripe'

/*
 * Facturación: catálogo, estado de la suscripción y uso del plan, sesiones de Checkout y del
 * Portal de clientes de Stripe. La tabla `subscriptions` solo la escribe el sistema (RLS: los
 * miembros solo leen) → las escrituras van con `withSystem` filtrando SIEMPRE por tenant.
 */

export type BillingDeps = Pick<AppDeps, 'env' | 'data'>

export function listPlans(): { items: Plan[] } {
  return { items: [...PLAN_CATALOG] }
}

function toSubscription(row: typeof subscriptions.$inferSelect): Subscription {
  return {
    plan: row.plan,
    status: row.status as SubscriptionStatus,
    currentPeriodStart: iso(row.currentPeriodStart),
    currentPeriodEnd: iso(row.currentPeriodEnd),
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    canceledAt: iso(row.canceledAt),
    trialEnd: iso(row.trialEnd),
  }
}

export async function getOverview(deps: BillingDeps, scope: Scope): Promise<BillingOverview> {
  return scope.db.read(async (tx) => {
    const [tenant] = await tx
      .select({
        plan: tenants.plan,
        tz: sql<string | null>`${tenants.settings}->>'timezone'`,
      })
      .from(tenants)
      .where(eq(tenants.id, scope.auth.tenant.id))
    const tz = tenant?.tz || 'America/Bogota'
    const monthStart = sql`(date_trunc('month', now() at time zone ${tz}) at time zone ${tz})`
    const [[sub], [props], [seats], [monthLeads]] = await Promise.all([
      tx.select().from(subscriptions).limit(1),
      tx.select({ n: count() }).from(properties),
      tx.select({ n: count() }).from(users).where(eq(users.isActive, true)),
      tx
        .select({
          n: count(),
          over: sql<number>`count(*) filter (where ${leads.overPlan})::int`,
        })
        .from(leads)
        // los contactos que aún no responden no son leads (no cuentan en el uso).
        .where(and(isLead, gte(leads.createdAt, monthStart))),
    ])
    const subscription = sub ? toSubscription(sub) : null
    const reason = subscriptionBlockReason(deps.env, subscription)
    const tenantId = scope.auth.tenant.id
    const [storage, aiToday] = await Promise.all([
      storageUsage(deps, tenantId),
      aiUsageToday(deps, tenantId),
    ])
    return {
      plan: getPlan(subscription?.plan ?? tenant?.plan),
      subscription,
      usage: {
        properties: props?.n ?? 0,
        users: seats?.n ?? 0,
        leadsThisMonth: monthLeads?.n ?? 0,
        leadsOverPlanThisMonth: Number(monthLeads?.over ?? 0),
        storageBytes: storage,
        aiRequestsToday: aiToday,
      },
      canCreate: reason === null,
      blockedReason: reason,
      stripeConfigured: stripeConfigured(deps.env),
      planLimitsEnabled: planLimitsEnabled(deps.env),
    }
  })
}

/** Cliente de Stripe del tenant: reutiliza el guardado o crea uno (y lo guarda). */
async function ensureCustomer(deps: BillingDeps, scope: Scope, plan: TenantPlan): Promise<string> {
  const tenantId = scope.auth.tenant.id
  const existing = await deps.data.withSystem(async (tx) => {
    const [row] = await tx
      .select({ customerId: subscriptions.stripeCustomerId })
      .from(subscriptions)
      .where(eq(subscriptions.tenantId, tenantId))
      .limit(1)
    return row?.customerId ?? null
  })
  if (existing) return existing
  const stripe = getStripe(deps.env)
  const customer = await stripe.customers.create(
    {
      name: scope.auth.tenant.name,
      email: scope.auth.email,
      metadata: { tenant_id: tenantId, tenant_slug: scope.auth.tenant.slug },
    },
    { idempotencyKey: `customer:${tenantId}:${scope.auth.userId}` },
  )
  // Si otra petición guardó un cliente primero, se conserva el suyo.
  return deps.data.withSystem(async (tx) => {
    await tx
      .insert(subscriptions)
      .values({ tenantId, stripeCustomerId: customer.id, plan, status: 'incomplete' })
      .onConflictDoNothing({ target: subscriptions.tenantId })
    const [row] = await tx
      .select({ customerId: subscriptions.stripeCustomerId })
      .from(subscriptions)
      .where(eq(subscriptions.tenantId, tenantId))
      .limit(1)
    return row?.customerId ?? customer.id
  })
}

export async function createCheckout(
  deps: BillingDeps,
  scope: Scope,
  input: CheckoutInput,
): Promise<RedirectUrl> {
  const stripe = getStripe(deps.env)
  if (!isCatalogPlan(input.planId)) {
    throw errors.validation('Plan no válido', [{ path: ['planId'], message: 'Plan no válido' }])
  }
  const plan = getPlan(input.planId).id as TenantPlan
  const price = priceIdFor(deps.env, plan)
  if (!price) throw errors.notConfigured(`El precio de Stripe del plan ${plan}`)
  const tenantId = scope.auth.tenant.id
  const customer = await ensureCustomer(deps, scope, plan)
  const base = deps.env.PUBLIC_APP_URL.replace(/\/$/, '')
  const minute = Math.floor(Date.now() / 60_000)
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'subscription',
      customer,
      line_items: [{ price, quantity: 1 }],
      client_reference_id: tenantId,
      metadata: { tenant_id: tenantId, plan },
      subscription_data: { metadata: { tenant_id: tenantId, plan } },
      success_url: `${base}/billing?checkout=success`,
      cancel_url: `${base}/billing?checkout=cancelled`,
      allow_promotion_codes: true,
      locale: 'es',
    },
    // Doble clic / reintento en el mismo minuto → la misma sesión.
    { idempotencyKey: `checkout:${tenantId}:${plan}:${scope.auth.userId}:${minute}` },
  )
  if (!session.url) throw errors.badRequest('Stripe no devolvió la URL de pago')
  await scope.db.run((tx) =>
    audit(tx, scope, {
      action: 'billing.checkout_started',
      entity: 'subscription',
      entityId: tenantId,
      diff: { plan, sessionId: session.id },
    }),
  )
  return { url: session.url }
}

export async function createPortal(deps: BillingDeps, scope: Scope): Promise<RedirectUrl> {
  const stripe = getStripe(deps.env)
  const tenantId = scope.auth.tenant.id
  const customer = await scope.db.read(async (tx) => {
    const [row] = await tx
      .select({ customerId: subscriptions.stripeCustomerId })
      .from(subscriptions)
      .limit(1)
    return row?.customerId ?? null
  })
  if (!customer) throw errors.notFound('Cliente de facturación')
  const session = await stripe.billingPortal.sessions.create({
    customer,
    return_url: `${deps.env.PUBLIC_APP_URL.replace(/\/$/, '')}/billing`,
  })
  await scope.db.run((tx) =>
    audit(tx, scope, {
      action: 'billing.portal_opened',
      entity: 'subscription',
      entityId: tenantId,
    }),
  )
  return { url: session.url }
}
