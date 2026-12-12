import { billingOverviewSchema, redirectUrlSchema } from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { api, isApiError } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

export const billingOverviewQuery = () =>
  queryOptions({
    queryKey: queryKeys.billing.subscription(),
    queryFn: ({ signal }) => api.get('/v1/billing', { schema: billingOverviewSchema, signal }),
    staleTime: STALE_TIMES.billing,
  })

export const startCheckout = (planId: string) =>
  api.post('/v1/billing/checkout', { planId }, { schema: redirectUrlSchema })

export const openBillingPortal = () =>
  api.post('/v1/billing/portal', undefined, { schema: redirectUrlSchema })

/** 503 de Stripe sin credenciales (o integración no configurada). */
export const isNotConfigured = (e: unknown) =>
  isApiError(e) && (e.code === 'INTEGRATION_NOT_CONFIGURED' || e.status === 503)

/** Redirección externa (Stripe Checkout / portal). Aislada para poder simularla en pruebas. */
export const redirectTo = (url: string) => window.location.assign(url)
