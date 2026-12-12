import { PLAN_CATALOG, type TenantPlan } from '@inmobiliaria/contracts'
import Stripe from 'stripe'
import type { Env } from '../../config/env'
import { errors } from '../../lib/errors'

/*
 * Cliente de Stripe (SDK oficial, versión de API fijada por el SDK). Se crea perezosamente y se
 * reutiliza por clave secreta. Sin `STRIPE_SECRET_KEY` la facturación queda "no configurada"
 * (503 INTEGRATION_NOT_CONFIGURED); el resto de la app funciona igual.
 */

const clients = new Map<string, Stripe>()

export function stripeConfigured(env: Env): boolean {
  return Boolean(env.STRIPE_SECRET_KEY)
}

/** Cliente para `env` o 503 si no está configurado. Las pruebas espían sus métodos. */
export function getStripe(env: Env): Stripe {
  const key = env.STRIPE_SECRET_KEY
  if (!key) throw errors.notConfigured('Stripe (facturación)')
  let client = clients.get(key)
  if (!client) {
    client = new Stripe(key, {
      maxNetworkRetries: 2,
      timeout: 15_000,
      appInfo: { name: 'Bizzgrowth ARM' },
    })
    clients.set(key, client)
  }
  return client
}

/** Precio mensual de Stripe de cada plan del catálogo (`STRIPE_PRICE_<PLAN>_MONTHLY`). */
function priceMap(env: Env): Partial<Record<TenantPlan, string>> {
  return { esencial: env.STRIPE_PRICE_ESENCIAL_MONTHLY }
}

export function priceIdFor(env: Env, plan: TenantPlan): string | null {
  return priceMap(env)[plan] ?? null
}

/** Plan del catálogo al que corresponde un precio de Stripe (fuente de verdad tras el Portal). */
export function planFromPriceId(env: Env, priceId: string | null | undefined): TenantPlan | null {
  if (!priceId) return null
  const map = priceMap(env)
  const found = PLAN_CATALOG.find((p) => map[p.id] === priceId)
  return found ? found.id : null
}
