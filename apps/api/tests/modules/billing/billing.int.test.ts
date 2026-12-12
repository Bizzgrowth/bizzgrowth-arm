import {
  type BillingOverview,
  billingOverviewSchema,
  type Plan,
  type RedirectUrl,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import type Stripe from 'stripe'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getStripe } from '../../../src/modules/billing/stripe'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

const WHSEC = 'whsec_prueba_firma_0123456789'
const PRICE = 'price_esencial_prueba'
const STRIPE_ENV = {
  STRIPE_SECRET_KEY: 'sk_test_prueba_0123456789',
  STRIPE_WEBHOOK_SECRET: WHSEC,
  STRIPE_PRICE_ESENCIAL_MONTHLY: PRICE,
}

let plain: IntApp
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let stripe: Stripe

/** Respuesta simulada del SDK (el tipo real incluye `lastResponse`). */
const resp = <T>(v: Record<string, unknown>) => v as unknown as Stripe.Response<T>

function fakeSubscription(tenantId: string, over: Record<string, unknown> = {}) {
  return {
    id: 'sub_prueba_1',
    object: 'subscription',
    customer: 'cus_prueba_1',
    status: 'active',
    metadata: { tenant_id: tenantId, plan: 'esencial' },
    cancel_at_period_end: false,
    cancel_at: null,
    canceled_at: null,
    trial_end: null,
    items: {
      object: 'list',
      data: [
        {
          id: 'si_1',
          price: { id: PRICE },
          current_period_start: 1_793_000_000,
          current_period_end: 1_795_600_000,
        },
      ],
    },
    ...over,
  }
}

async function sendWebhook(
  app: IntApp['app'],
  event: Record<string, unknown>,
  opts: { secret?: string; signature?: string | null } = {},
) {
  const payload = JSON.stringify(event)
  const signature =
    opts.signature === undefined
      ? stripe.webhooks.generateTestHeaderString({ payload, secret: opts.secret ?? WHSEC })
      : opts.signature
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (signature) headers['Stripe-Signature'] = signature
  const res = await app.request('/webhooks/stripe', { method: 'POST', headers, body: payload })
  return { status: res.status, body: (await res.json()) as { data?: Record<string, unknown> } }
}

const event = (id: string, type: string, object: Record<string, unknown>) => ({
  id,
  object: 'event',
  type,
  api_version: '2026-10-28.endive',
  created: Math.floor(Date.now() / 1000),
  data: { object },
})

const PROPERTY = {
  title: 'Apartamento de prueba',
  propertyType: 'apartment',
  operationType: 'sale',
  price: 300000000,
  city: 'Medellín',
  state: 'Antioquia',
}

const subRow = async (tenantId: string) => {
  const [row] = await t.admin<Record<string, unknown>[]>`
    select stripe_customer_id, stripe_subscription_id, stripe_price_id, plan, status,
           current_period_end, cancel_at_period_end, canceled_at
    from public.subscriptions where tenant_id = ${tenantId}`
  return row
}

beforeAll(async () => {
  plain = await buildIntApp()
  // Comportamiento con límites de plan ENCENDIDOS (por defecto están apagados: ver abajo).
  t = await buildIntApp({ ...STRIPE_ENV, PLAN_LIMITS_ENABLED: 'true' })
  stripe = getStripe(t.deps.env)
  A = await registerTenant(t.app, `Billing A ${uniq()}`)
  const email = `agente-${uniq()}@${TEST_DOMAIN}`
  // Con Stripe configurado y sin suscripción las altas están BLOQUEADAS (402): el agente se
  // invita desde la app sin Stripe (misma base y misma sesión).
  const adminPlain = new Client(plain.app)
  adminPlain.cookie = A.client.cookie
  await adminPlain.post<UserInviteResult>('/v1/users/invite', {
    email,
    fullName: 'Ag',
    role: 'agent',
  })
  await new Client(plain.app).post('/auth/reset-password', {
    token: tokenFromOutbox(plain.outbox, email),
    newPassword: 'Rio-Cauca-Amanecer-77',
  })
  agentA = new Client(t.app)
  await agentA.signIn(email, 'Rio-Cauca-Amanecer-77')
})
afterAll(async () => {
  vi.restoreAllMocks()
  await cleanupTestData(t.admin)
  await plain.close()
  await t.close()
})

describe('sin Stripe configurado', () => {
  it('catálogo y estado responden; checkout/portal/webhook → 503 INTEGRATION_NOT_CONFIGURED', async () => {
    const T = await registerTenant(plain.app, `Sin Stripe ${uniq()}`)
    const plans = await T.client.get<{ items: Plan[] }>('/v1/billing/plans')
    expect(plans.body.data.items.map((p) => p.id)).toEqual(['esencial'])
    const ov = await T.client.get<BillingOverview>('/v1/billing')
    expect(billingOverviewSchema.parse(ov.body.data)).toMatchObject({
      stripeConfigured: false,
      planLimitsEnabled: false,
      canCreate: true,
      blockedReason: null,
      subscription: null,
      usage: { properties: 0, users: 1, leadsThisMonth: 0, storageBytes: 0, aiRequestsToday: 0 },
    })
    for (const path of ['/v1/billing/checkout', '/v1/billing/portal']) {
      const res = await T.client.post(path, { planId: 'esencial' })
      expect(res.status).toBe(503)
      expect(res.body.error.code).toBe('INTEGRATION_NOT_CONFIGURED')
    }
    const wh = await plain.app.request('/webhooks/stripe', { method: 'POST', body: '{}' })
    expect(wh.status).toBe(503)
  })
})

describe('checkout y portal', () => {
  it('estado con Stripe configurado y sin suscripción → canCreate false', async () => {
    const ov = await A.client.get<BillingOverview>('/v1/billing')
    expect(ov.body.data).toMatchObject({ stripeConfigured: true, canCreate: false })
    expect(ov.body.data.blockedReason).toContain('Activa tu suscripción')
  })

  it('sin suscripción activa las altas se BLOQUEAN con 402 PLAN_LIMIT (reason subscription)', async () => {
    const prop = await A.client.post('/v1/properties', PROPERTY)
    expect(prop.status).toBe(402)
    expect(prop.body.error).toMatchObject({
      code: 'PLAN_LIMIT',
      details: { resource: 'properties', reason: 'subscription' },
    })
    expect(prop.body.error.message).toContain('Activa tu suscripción')
    const lead = await agentA.post('/v1/leads', { dataAuthorization: true, phone: '+573001112233' })
    expect(lead.status).toBe(402)
    expect(lead.body.error.details).toMatchObject({ resource: 'leadsPerMonth' })
    const invite = await A.client.post('/v1/users/invite', {
      email: `bloqueado-${uniq()}@${TEST_DOMAIN}`,
      fullName: 'Usuario Bloqueado',
      role: 'agent',
    })
    expect(invite.status).toBe(402)
    // Quien no tiene permiso para la acción no ve el 402: la autorización va antes.
    expect((await agentA.post('/v1/users/invite', {})).status).toBe(403)
  })

  it('agente no ve facturación (404 genérico); plan inexistente → 400; portal sin cliente → 404', async () => {
    expect((await agentA.post('/v1/billing/checkout', { planId: 'esencial' })).status).toBe(404)
    expect((await agentA.post('/v1/billing/portal')).status).toBe(404)
    expect((await agentA.get('/v1/billing')).status).toBe(404)
    expect((await A.client.post('/v1/billing/checkout', { planId: 'premium' })).status).toBe(400)
    expect((await A.client.post('/v1/billing/portal')).status).toBe(404)
  })

  it('crea cliente (una vez), sesión con metadata e idempotencia; reutiliza el cliente', async () => {
    const createCustomer = vi
      .spyOn(stripe.customers, 'create')
      .mockResolvedValue(resp<Stripe.Customer>({ id: 'cus_prueba_1' }))
    const createSession = vi
      .spyOn(stripe.checkout.sessions, 'create')
      .mockResolvedValue(
        resp<Stripe.Checkout.Session>({ id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' }),
      )
    const res = await A.client.post<RedirectUrl>('/v1/billing/checkout', { planId: 'esencial' })
    expect(res.status).toBe(200)
    expect(res.body.data.url).toBe('https://checkout.stripe.test/cs_1')
    expect(createCustomer).toHaveBeenCalledTimes(1)
    const [params, options] = createSession.mock.calls[0] ?? []
    expect(params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_prueba_1',
      line_items: [{ price: PRICE, quantity: 1 }],
      client_reference_id: A.tenantId,
      metadata: { tenant_id: A.tenantId, plan: 'esencial' },
      subscription_data: { metadata: { tenant_id: A.tenantId, plan: 'esencial' } },
      success_url: `${ORIGIN}/billing?checkout=success`,
    })
    expect(options?.idempotencyKey).toMatch(new RegExp(`^checkout:${A.tenantId}:esencial:`))
    expect(await subRow(A.tenantId)).toMatchObject({
      stripe_customer_id: 'cus_prueba_1',
      status: 'incomplete',
    })
    await A.client.post('/v1/billing/checkout', { planId: 'esencial' })
    expect(createCustomer).toHaveBeenCalledTimes(1)
    expect(createSession.mock.calls[1]?.[0]).toMatchObject({ customer: 'cus_prueba_1' })

    const portal = vi
      .spyOn(stripe.billingPortal.sessions, 'create')
      .mockResolvedValue(
        resp<Stripe.BillingPortal.Session>({ id: 'bps_1', url: 'https://portal.stripe.test/1' }),
      )
    const p = await A.client.post<RedirectUrl>('/v1/billing/portal')
    expect(p.body.data.url).toBe('https://portal.stripe.test/1')
    expect(portal.mock.calls[0]?.[0]).toMatchObject({ customer: 'cus_prueba_1' })
  })
})

describe('webhook', () => {
  /** "Stripe": estado ACTUAL de cada suscripción (lo que devuelve subscriptions.retrieve). */
  const remote = new Map<string, Record<string, unknown>>()
  let retrieve: ReturnType<typeof vi.fn>

  beforeAll(() => {
    retrieve = vi.fn(async (id: string) => {
      const sub = remote.get(id)
      if (!sub) {
        throw Object.assign(new Error(`No such subscription: '${id}'`), {
          code: 'resource_missing',
          statusCode: 404,
        })
      }
      return resp<Stripe.Subscription>(sub)
    })
    vi.spyOn(stripe.subscriptions, 'retrieve').mockImplementation(
      retrieve as unknown as typeof stripe.subscriptions.retrieve,
    )
  })

  it('sin firma o con firma inválida → 400 (no procesa)', async () => {
    const ev = event('evt_bad', 'customer.subscription.updated', fakeSubscription(A.tenantId))
    expect((await sendWebhook(t.app, ev, { signature: null })).status).toBe(400)
    expect((await sendWebhook(t.app, ev, { secret: 'whsec_otro' })).status).toBe(400)
    expect((await sendWebhook(t.app, ev, { signature: 't=1,v1=abc' })).status).toBe(400)
  })

  it('checkout.session.completed → suscripción activa con periodos de items; idempotente', async () => {
    remote.set('sub_prueba_1', fakeSubscription(A.tenantId))
    const ev = event('evt_checkout_1', 'checkout.session.completed', {
      id: 'cs_1',
      object: 'checkout.session',
      mode: 'subscription',
      subscription: 'sub_prueba_1',
      customer: 'cus_prueba_1',
      client_reference_id: A.tenantId,
      metadata: { tenant_id: A.tenantId, plan: 'esencial' },
    })
    const res = await sendWebhook(t.app, ev)
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ received: true })
    expect(retrieve).toHaveBeenCalledWith('sub_prueba_1')
    const row = await subRow(A.tenantId)
    expect(row).toMatchObject({
      stripe_subscription_id: 'sub_prueba_1',
      stripe_price_id: PRICE,
      plan: 'esencial',
      status: 'active',
    })
    expect((row?.current_period_end as Date | undefined)?.toISOString()).toBe(
      new Date(1_795_600_000 * 1000).toISOString(),
    )
    const again = await sendWebhook(t.app, ev)
    expect(again.status).toBe(200)
    expect(again.body.data).toEqual({ received: true, duplicate: true })
    const audits = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'billing.checkout_completed'`
    expect(audits[0]?.n).toBe(1)
    const ov = await A.client.get<BillingOverview>('/v1/billing')
    expect(ov.body.data).toMatchObject({ canCreate: true, subscription: { status: 'active' } })
    // Suscripción activa: las altas vuelven a funcionar.
    expect((await A.client.post('/v1/properties', PROPERTY)).status).toBe(201)
  })

  it('subscription.updated (cancel_at), invoice.payment_failed (parent.subscription_details), deleted', async () => {
    remote.set('sub_prueba_1', fakeSubscription(A.tenantId, { cancel_at: 1_795_600_000 }))
    const upd = await sendWebhook(
      t.app,
      event(
        'evt_upd_1',
        'customer.subscription.updated',
        fakeSubscription(A.tenantId, { metadata: {}, cancel_at: 1_795_600_000 }),
      ),
    )
    expect(upd.status).toBe(200)
    expect(await subRow(A.tenantId)).toMatchObject({ cancel_at_period_end: true, status: 'active' })

    remote.set(
      'sub_prueba_1',
      fakeSubscription(A.tenantId, { status: 'past_due', cancel_at: 1_795_600_000 }),
    )
    const failed = await sendWebhook(
      t.app,
      event('evt_inv_1', 'invoice.payment_failed', {
        id: 'in_1',
        object: 'invoice',
        attempt_count: 1,
        parent: {
          type: 'subscription_details',
          subscription_details: { subscription: 'sub_prueba_1', metadata: {} },
        },
      }),
    )
    expect(failed.body.data).toEqual({ received: true })
    expect((await subRow(A.tenantId))?.status).toBe('past_due')
    const [pf] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'billing.payment_failed'`
    expect(pf?.n).toBe(1)

    remote.set(
      'sub_prueba_1',
      fakeSubscription(A.tenantId, { status: 'canceled', canceled_at: 1_794_000_000 }),
    )
    const del = await sendWebhook(
      t.app,
      event(
        'evt_del_1',
        'customer.subscription.deleted',
        fakeSubscription(A.tenantId, { status: 'canceled', canceled_at: 1_794_000_000 }),
      ),
    )
    expect(del.status).toBe(200)
    expect(await subRow(A.tenantId)).toMatchObject({ status: 'canceled', plan: 'esencial' })
    const [tenant] = await t.admin<{ plan: string }[]>`
      select plan from public.tenants where id = ${A.tenantId}`
    expect(tenant?.plan).toBe('esencial')
    const ov = await A.client.get<BillingOverview>('/v1/billing')
    expect(ov.body.data.canCreate).toBe(false)
    expect(ov.body.data.blockedReason).toContain('cancelada')
  })

  it('orden de eventos (5.7): un updated viejo que llega después del deleted no reactiva', async () => {
    // Stripe entrega tarde un evento anterior a la cancelación (status active en su objeto).
    const late = event(
      'evt_upd_viejo',
      'customer.subscription.updated',
      fakeSubscription(A.tenantId, { status: 'active' }),
    )
    late.created -= 3600
    const res = await sendWebhook(t.app, late)
    expect(res.status).toBe(200)
    expect(retrieve).toHaveBeenLastCalledWith('sub_prueba_1')
    expect(await subRow(A.tenantId)).toMatchObject({ status: 'canceled' })
    expect((await A.client.get<BillingOverview>('/v1/billing')).body.data.canCreate).toBe(false)
  })

  it('pago fallido sin poder leer la suscripción en Stripe: marca past_due igual', async () => {
    const B = await registerTenant(t.app, `Billing B ${uniq()}`)
    await t.admin`insert into public.subscriptions
      (tenant_id, stripe_customer_id, stripe_subscription_id, plan, status)
      values (${B.tenantId}, 'cus_b', 'sub_b_borrada', 'esencial', 'active')`
    const res = await sendWebhook(
      t.app,
      event('evt_inv_b', 'invoice.payment_failed', {
        id: 'in_b',
        object: 'invoice',
        attempt_count: 2,
        parent: {
          type: 'subscription_details',
          subscription_details: { subscription: 'sub_b_borrada', metadata: {} },
        },
      }),
    )
    expect(res.body.data).toEqual({ received: true })
    expect((await subRow(B.tenantId))?.status).toBe('past_due')
  })

  it('eventos no manejados o de tenants desconocidos se aceptan sin efectos', async () => {
    const other = await sendWebhook(t.app, event('evt_x', 'charge.succeeded', { id: 'ch_1' }))
    expect(other.body.data).toEqual({ received: true, ignored: true })
    const unknown = await sendWebhook(
      t.app,
      event(
        'evt_unk',
        'customer.subscription.updated',
        fakeSubscription('00000000-0000-4000-8000-000000000000', {
          id: 'sub_desconocida',
          customer: 'cus_desconocido',
        }),
      ),
    )
    expect(unknown.body.data).toEqual({ received: true, ignored: true })
  })
})

describe('límites de plan apagados (por defecto: alianza, sin planes)', () => {
  it('con Stripe y sin suscripción NO bloquea: canCreate true y altas 201', async () => {
    const off = await buildIntApp(STRIPE_ENV)
    try {
      const T = await registerTenant(off.app, `Sin limites ${uniq()}`)
      const ov = await T.client.get<BillingOverview>('/v1/billing')
      expect(ov.body.data).toMatchObject({
        stripeConfigured: true,
        planLimitsEnabled: false,
        canCreate: true,
        blockedReason: null,
      })
      expect((await T.client.post('/v1/properties', PROPERTY)).status).toBe(201)
      expect(
        (await T.client.post('/v1/leads', { dataAuthorization: true, phone: '+573001119988' }))
          .status,
      ).toBe(201)
    } finally {
      await off.close()
    }
  })
})
