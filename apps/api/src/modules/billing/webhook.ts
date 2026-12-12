import { isCatalogPlan, SUBSCRIPTION_STATUSES, type TenantPlan } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type Stripe from 'stripe'
import type { Tx } from '../../db/client'
import { inboundDedup, subscriptions, tenants } from '../../db/schema'
import { auditSystem } from '../../lib/audit'
import { AppError, errors } from '../../lib/errors'
import type { Logger } from '../../lib/logger'
import type { BillingDeps } from './service'
import { getStripe, planFromPriceId } from './stripe'

/*
 * `POST /webhooks/stripe`: verifica la firma (`Stripe-Signature`, cuerpo CRUDO) antes de leer
 * nada; deduplica por `event.id` (tabla `inbound_dedup`, proveedor 'stripe') en la MISMA
 * transacción que aplica el cambio → si falla, se revierte y Stripe reintenta.
 * Campos de la API de Stripe ≥ 2025-03 (SDK v20+): periodos en `items.data[0].current_period_*`
 * y la suscripción de una factura en `invoice.parent.subscription_details.subscription`.
 * Corrige v1: al borrar la suscripción ponía `tenants.plan = null` (viola NOT NULL); ahora se
 * conserva el plan y la suscripción queda `canceled`.
 *
 * Orden de eventos (5.7): Stripe NO garantiza el orden de entrega (un `updated` viejo puede
 * llegar después de un `deleted`). En vez de aplicar el objeto del evento, se relee la
 * suscripción ACTUAL en Stripe (`subscriptions.retrieve`, fuente de verdad) y se aplica ese
 * estado: el resultado es el mismo sin importar el orden ni las repeticiones, y no hace falta
 * guardar el `created` del último evento aplicado. Si Stripe ya no la encuentra
 * (`resource_missing`), se usa el objeto del evento. Otros fallos de red → 500 y Stripe
 * reintenta (la deduplicación se registra en la misma transacción, que no llegó a abrirse).
 */

export interface WebhookResult {
  received: true
  duplicate?: boolean
  ignored?: boolean
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const toDate = (s: number | null | undefined) => (s ? new Date(s * 1000) : null)
const idOf = (v: string | { id: string } | null | undefined) =>
  typeof v === 'string' ? v : (v?.id ?? null)

type SubStatus = (typeof SUBSCRIPTION_STATUSES)[number]
const asStatus = (s: string): SubStatus =>
  (SUBSCRIPTION_STATUSES as readonly string[]).includes(s) ? (s as SubStatus) : 'incomplete'

/** Datos de una suscripción de Stripe → columnas. */
function subscriptionValues(env: BillingDeps['env'], sub: Stripe.Subscription) {
  const item = sub.items.data[0]
  return {
    stripeCustomerId: idOf(sub.customer) ?? '',
    stripeSubscriptionId: sub.id,
    stripePriceId: item?.price.id ?? null,
    plan: planFromPriceId(env, item?.price.id),
    status: asStatus(sub.status),
    currentPeriodStart: toDate(item?.current_period_start),
    currentPeriodEnd: toDate(item?.current_period_end),
    // La API reciente usa `cancel_at` (fecha) al cancelar desde el Portal.
    cancelAtPeriodEnd: sub.cancel_at_period_end || sub.cancel_at != null,
    canceledAt: toDate(sub.canceled_at),
    trialEnd: toDate(sub.trial_end),
  }
}

async function tenantExists(tx: Tx, id: string | null | undefined): Promise<string | null> {
  if (!id || !UUID_RE.test(id)) return null
  const [row] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, id))
  return row?.id ?? null
}

/** Tenant de una suscripción: metadata → fila por id de suscripción → fila por cliente. */
async function resolveTenant(
  tx: Tx,
  sub: { id: string; metadata: Stripe.Metadata | null; customer: string | { id: string } },
) {
  const fromMeta = await tenantExists(tx, sub.metadata?.tenant_id)
  if (fromMeta) return fromMeta
  const [bySub] = await tx
    .select({ tenantId: subscriptions.tenantId })
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, sub.id))
  if (bySub) return bySub.tenantId
  const customer = idOf(sub.customer)
  if (!customer) return null
  const [byCustomer] = await tx
    .select({ tenantId: subscriptions.tenantId })
    .from(subscriptions)
    .where(eq(subscriptions.stripeCustomerId, customer))
  return byCustomer?.tenantId ?? null
}

async function upsertSubscription(
  tx: Tx,
  tenantId: string,
  values: ReturnType<typeof subscriptionValues>,
  fallbackPlan: TenantPlan | null,
) {
  const [current] = await tx
    .select({ plan: subscriptions.plan })
    .from(subscriptions)
    .where(eq(subscriptions.tenantId, tenantId))
  const plan =
    values.plan ?? fallbackPlan ?? (current?.plan as TenantPlan | undefined) ?? 'esencial'
  const row = { ...values, plan }
  await tx
    .insert(subscriptions)
    .values({ tenantId, ...row })
    .onConflictDoUpdate({ target: subscriptions.tenantId, set: row })
  // El plan del tenant se sincroniza solo si el precio corresponde a un plan del catálogo.
  if (values.plan ?? fallbackPlan) {
    await tx.update(tenants).set({ plan }).where(eq(tenants.id, tenantId))
  }
  return plan
}

async function onCheckoutCompleted(
  tx: Tx,
  deps: BillingDeps,
  log: Logger,
  session: Stripe.Checkout.Session,
  sub: Stripe.Subscription | null,
) {
  if (session.mode !== 'subscription' || !sub) return false
  const tenantId =
    (await tenantExists(tx, session.metadata?.tenant_id)) ??
    (await tenantExists(tx, session.client_reference_id))
  if (!tenantId) {
    log.error({ sessionId: session.id }, 'stripe: checkout sin tenant resoluble')
    return false
  }
  const metaPlan = session.metadata?.plan
  const fallback = metaPlan && isCatalogPlan(metaPlan) ? (metaPlan as TenantPlan) : null
  const plan = await upsertSubscription(tx, tenantId, subscriptionValues(deps.env, sub), fallback)
  await auditSystem(tx, {
    tenantId,
    action: 'billing.checkout_completed',
    entity: 'subscription',
    entityId: sub.id,
    diff: { plan, status: sub.status },
  })
  return true
}

async function onSubscriptionChanged(
  tx: Tx,
  deps: BillingDeps,
  log: Logger,
  sub: Stripe.Subscription,
  deleted: boolean,
) {
  const tenantId = await resolveTenant(tx, sub)
  if (!tenantId) {
    log.error({ subscriptionId: sub.id }, 'stripe: suscripción sin tenant resoluble')
    return false
  }
  const values = subscriptionValues(deps.env, sub)
  if (deleted) {
    Object.assign(values, { status: 'canceled', canceledAt: values.canceledAt ?? new Date() })
  }
  const plan = await upsertSubscription(tx, tenantId, values, null)
  await auditSystem(tx, {
    tenantId,
    action: deleted ? 'billing.subscription_deleted' : 'billing.subscription_updated',
    entity: 'subscription',
    entityId: sub.id,
    diff: { plan, status: values.status, cancelAtPeriodEnd: values.cancelAtPeriodEnd },
  })
  return true
}

/**
 * Pago fallido: audita y, si no se pudo leer el estado actual en Stripe (`markPastDue`), marca
 * `past_due` (con el estado actual ya aplicado, se respeta el que diga Stripe).
 */
async function onPaymentFailed(tx: Tx, log: Logger, invoice: Stripe.Invoice, markPastDue: boolean) {
  const subscriptionId = idOf(invoice.parent?.subscription_details?.subscription)
  if (!subscriptionId) return false
  const [row] = markPastDue
    ? await tx
        .update(subscriptions)
        .set({ status: 'past_due' })
        .where(eq(subscriptions.stripeSubscriptionId, subscriptionId))
        .returning({ tenantId: subscriptions.tenantId })
    : await tx
        .select({ tenantId: subscriptions.tenantId })
        .from(subscriptions)
        .where(eq(subscriptions.stripeSubscriptionId, subscriptionId))
  if (!row) {
    log.warn({ subscriptionId }, 'stripe: pago fallido de una suscripción desconocida')
    return false
  }
  await auditSystem(tx, {
    tenantId: row.tenantId,
    action: 'billing.payment_failed',
    entity: 'subscription',
    entityId: subscriptionId,
    diff: { invoiceId: invoice.id, attempt: invoice.attempt_count },
  })
  return true
}

/** Estado actual de una suscripción en Stripe (o null si ya no existe). */
async function latestSubscription(stripe: Stripe, id: string): Promise<Stripe.Subscription | null> {
  try {
    return await stripe.subscriptions.retrieve(id)
  } catch (err) {
    const code = (err as { code?: string; statusCode?: number }) ?? {}
    if (code.code === 'resource_missing' || code.statusCode === 404) return null
    throw err
  }
}

const HANDLED = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
])

export async function handleStripeWebhook(
  deps: BillingDeps,
  log: Logger,
  rawBody: string,
  signature: string | undefined,
): Promise<WebhookResult> {
  const secret = deps.env.STRIPE_WEBHOOK_SECRET
  const stripe = getStripe(deps.env)
  if (!secret) throw errors.notConfigured('El webhook de Stripe (STRIPE_WEBHOOK_SECRET)')
  if (!signature) throw new AppError(400, 'BAD_REQUEST', 'Falta la firma de Stripe')
  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, secret)
  } catch {
    throw new AppError(400, 'BAD_REQUEST', 'Firma de Stripe inválida')
  }
  if (!HANDLED.has(event.type)) return { received: true, ignored: true }

  // E/S externa ANTES de abrir la transacción: estado actual de la suscripción (orden).
  let checkoutSub: Stripe.Subscription | null = null
  let currentSub: Stripe.Subscription | null = null
  if (event.type === 'checkout.session.completed') {
    const subId = idOf(event.data.object.subscription)
    if (event.data.object.mode === 'subscription' && subId) {
      checkoutSub = await stripe.subscriptions.retrieve(subId)
    }
  } else if (event.type.startsWith('customer.subscription.')) {
    const obj = event.data.object as Stripe.Subscription
    currentSub = (await latestSubscription(stripe, obj.id)) ?? obj
  } else if (event.type === 'invoice.payment_failed') {
    const subId = idOf(event.data.object.parent?.subscription_details?.subscription)
    if (subId) currentSub = await latestSubscription(stripe, subId)
  }

  return deps.data.withSystem(async (tx) => {
    const [fresh] = await tx
      .insert(inboundDedup)
      .values({ provider: 'stripe', messageId: event.id })
      .onConflictDoNothing()
      .returning({ id: inboundDedup.messageId })
    if (!fresh) {
      log.info({ eventId: event.id, type: event.type }, 'stripe: evento repetido ignorado')
      return { received: true, duplicate: true }
    }
    let applied = false
    switch (event.type) {
      case 'checkout.session.completed':
        applied = await onCheckoutCompleted(tx, deps, log, event.data.object, checkoutSub)
        break
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const sub = currentSub ?? event.data.object
        // `deleted` también si el evento es viejo pero la suscripción ya está cancelada.
        const deleted = event.type === 'customer.subscription.deleted' || sub.status === 'canceled'
        applied = await onSubscriptionChanged(tx, deps, log, sub, deleted)
        break
      }
      case 'invoice.payment_failed':
        if (currentSub) {
          await onSubscriptionChanged(tx, deps, log, currentSub, currentSub.status === 'canceled')
        }
        applied = await onPaymentFailed(tx, log, event.data.object, !currentSub)
        break
    }
    log.info({ eventId: event.id, type: event.type, applied }, 'stripe: evento procesado')
    return applied ? { received: true } : { received: true, ignored: true }
  })
}
