import {
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_DISABLED_REASONS,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_SECRET_PREFIX,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEventType,
} from '@inmobiliaria/contracts'
import type { DeliveryRow, EndpointRow } from './repo'

const iso = (d: Date | null) => d?.toISOString() ?? null

const isEvent = (v: string): v is WebhookEventType =>
  (WEBHOOK_EVENT_TYPES as readonly string[]).includes(v)

export const isWebhookEventType = isEvent

export function toEndpoint(r: EndpointRow): WebhookEndpoint {
  const reason = (WEBHOOK_DISABLED_REASONS as readonly string[]).includes(r.disabledReason ?? '')
    ? (r.disabledReason as WebhookEndpoint['disabledReason'])
    : null
  return {
    id: r.id,
    url: r.url,
    description: r.description,
    events: r.events.filter(isEvent),
    status: r.status === 'disabled' ? 'disabled' : 'active',
    disabledReason: r.status === 'disabled' ? reason : null,
    disabledAt: iso(r.disabledAt),
    secretPrefix: `${WEBHOOK_SECRET_PREFIX}${r.secretPrefix}`,
    consecutiveFailures: r.consecutiveFailures,
    lastSuccessAt: iso(r.lastSuccessAt),
    lastFailureAt: iso(r.lastFailureAt),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

export function toDelivery(r: DeliveryRow): WebhookDelivery {
  const status = (WEBHOOK_DELIVERY_STATUSES as readonly string[]).includes(r.status)
    ? (r.status as WebhookDeliveryStatus)
    : 'pending'
  return {
    id: r.id,
    endpointId: r.endpointId,
    eventId: r.eventId,
    eventType: r.eventType,
    status,
    attempts: r.attempts,
    responseStatus: r.responseStatus,
    durationMs: r.durationMs,
    lastError: r.lastError,
    nextAttemptAt: status === 'pending' || status === 'retrying' ? iso(r.nextAttemptAt) : null,
    lastAttemptAt: iso(r.lastAttemptAt),
    completedAt: iso(r.completedAt),
    isTest: r.isTest,
    payloadAvailable: r.payload !== null,
    createdAt: r.createdAt.toISOString(),
  }
}
