import { checkoutSchema, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as service from './service'
import { handleStripeWebhook } from './webhook'

/**
 * `/v1/billing` — catálogo y estado: cualquier rol del tenant; checkout y portal: `billing:manage`
 * (admin). Sin Stripe configurado → 503 INTEGRATION_NOT_CONFIGURED (la UI lo muestra).
 */
export function billingRoutes(deps: service.BillingDeps) {
  const r = new Hono<AppEnv>()

  r.get('/plans', (c) => c.json(ok(service.listPlans())))

  r.get('/', async (c) => c.json(ok(await service.getOverview(deps, scopeOf(c)))))

  r.post('/checkout', validate('json', checkoutSchema), async (c) =>
    c.json(ok(await service.createCheckout(deps, scopeOf(c), c.req.valid('json')))),
  )

  r.post('/portal', async (c) => c.json(ok(await service.createPortal(deps, scopeOf(c)))))

  return r
}

/** `POST /webhooks/stripe` (sin sesión; firma verificada sobre el cuerpo crudo). */
export function stripeWebhookRoutes(deps: service.BillingDeps) {
  const r = new Hono<AppEnv>()
  r.post('/', async (c) => {
    const raw = await c.req.text()
    const result = await handleStripeWebhook(deps, c.var.log, raw, c.req.header('stripe-signature'))
    return c.json(ok(result))
  })
  return r
}
