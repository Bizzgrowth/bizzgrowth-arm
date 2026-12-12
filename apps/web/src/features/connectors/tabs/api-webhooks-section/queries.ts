import {
  paginatedSchema,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_TEST_EVENT,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEndpointCreated,
  type WebhookEventType,
  webhookDeliverySchema,
  webhookEndpointSchema,
} from '@inmobiliaria/contracts'
import { z } from 'zod'
import { api } from '@/lib/api-client'

/* Claves de caché, consultas y helpers puros de los webhooks salientes. */

export const webhookKeys = {
  all: ['webhook-endpoints'] as const,
  list: () => ['webhook-endpoints', 'list'] as const,
  deliveries: (id: string, filters: Record<string, unknown> = {}) =>
    ['webhook-endpoints', 'deliveries', id, filters] as const,
}

export const listSchema = z.object({ items: z.array(webhookEndpointSchema) })
export type List = z.infer<typeof listSchema>
export const deliveriesSchema = paginatedSchema(webhookDeliverySchema)

export const webhookEndpointsQuery = {
  queryKey: webhookKeys.list(),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api.get('/v1/webhook-endpoints', { schema: listSchema, signal }),
}

export const eventLabel = (t: string) =>
  t === WEBHOOK_TEST_EVENT ? 'Envío de prueba' : (WEBHOOK_EVENT_LABELS[t as WebhookEventType] ?? t)

export function endpointState(e: WebhookEndpoint): {
  label: string
  variant: 'success' | 'secondary' | 'destructive' | 'warning'
} {
  if (e.status === 'disabled') {
    return e.disabledReason === 'failures'
      ? { label: 'Desactivado por fallos', variant: 'destructive' }
      : { label: 'Desactivado', variant: 'secondary' }
  }
  if (e.consecutiveFailures > 0) return { label: 'Con fallos', variant: 'warning' }
  return { label: 'Activo', variant: 'success' }
}

export const deliveryVariant: Record<
  WebhookDeliveryStatus,
  'success' | 'secondary' | 'warning' | 'destructive'
> = {
  succeeded: 'success',
  pending: 'secondary',
  retrying: 'warning',
  dead: 'destructive',
}

export type Pending = { kind: 'rotate' | 'delete' | 'disable'; endpoint: WebhookEndpoint }
export type Revealed = {
  title: string
  description: string
  created: WebhookEndpointCreated
  /** Ofrecer «Enviar prueba» en el mismo diálogo (al crear). */
  offerTest?: boolean
}
