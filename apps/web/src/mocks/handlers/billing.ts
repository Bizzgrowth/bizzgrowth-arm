import { type BillingOverview, getPlan, PLAN_CATALOG } from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, json, minutesAgo, requireAdmin, v1 } from './shared-b'

/**
 * Facturación de demostración. Cambia `STRIPE_CONFIGURED` a `true` para simular Stripe listo
 * (checkout/portal devuelven una URL); en `false` la UI muestra "Facturación no configurada".
 */
const STRIPE_CONFIGURED = false

const overview = (): BillingOverview => ({
  plan: getPlan('esencial'),
  subscription: {
    plan: 'esencial',
    status: 'trialing',
    currentPeriodStart: minutesAgo(5 * 24 * 60),
    currentPeriodEnd: minutesAgo(-9 * 24 * 60),
    cancelAtPeriodEnd: false,
    canceledAt: null,
    trialEnd: minutesAgo(-9 * 24 * 60),
  },
  usage: {
    properties: 14,
    users: 3,
    leadsThisMonth: 182,
    leadsOverPlanThisMonth: 0,
    // Entero: el contrato exige bytes enteros (3,2 GB exactos daban un decimal).
    storageBytes: Math.round(3.2 * 1024 ** 3),
    aiRequestsToday: 27,
  },
  canCreate: true,
  blockedReason: null,
  planLimitsEnabled: false,
  stripeConfigured: STRIPE_CONFIGURED,
})

const notConfigured = () =>
  apiError(503, 'INTEGRATION_NOT_CONFIGURED', 'La facturación (Stripe) no está configurada')

export const billingHandlers: HttpHandler[] = [
  http.get(v1('/billing/plans'), () => json({ items: PLAN_CATALOG })),
  http.get(v1('/billing'), async () => {
    await delay(300)
    return json(overview())
  }),
  http.post(v1('/billing/checkout'), async () => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    if (!STRIPE_CONFIGURED) return notConfigured()
    return json({ url: 'https://checkout.stripe.com/c/pay/cs_test_demo' })
  }),
  http.post(v1('/billing/portal'), async () => {
    await delay(500)
    const denied = requireAdmin()
    if (denied) return denied
    if (!STRIPE_CONFIGURED) return notConfigured()
    return apiError(404, 'NOT_FOUND', 'No hay cliente de Stripe para esta inmobiliaria')
  }),
]
