import {
  WEBHOOK_TEST_EVENT,
  type WebhookDelivery,
  type WebhookEndpoint,
  webhookEndpointCreateSchema,
  webhookEndpointUpdateSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, daysAgo, hoursAgo, json, minutesAgo, requireAdmin, uuid, v1 } from './shared-b'

/* Webhooks salientes en modo demo (MSW): endpoints y entregas en memoria. */

const endpoints: WebhookEndpoint[] = [
  {
    id: 'f0a1b2c3-1d2e-4f3a-8b4c-5d6e7f8a9b01',
    url: 'https://crm.andina-propiedades.co/webhooks/inmo',
    description: 'CRM de ventas',
    events: ['lead.created', 'lead.status_changed', 'appointment.created', 'appointment.cancelled'],
    status: 'active',
    disabledReason: null,
    disabledAt: null,
    secretPrefix: 'whsec_7c1e9a02',
    consecutiveFailures: 0,
    lastSuccessAt: minutesAgo(12),
    lastFailureAt: daysAgo(3),
    createdAt: daysAgo(30),
    updatedAt: daysAgo(3),
  },
  {
    id: 'f0a1b2c3-2e3f-4a4b-9c5d-6e7f8a9b0c02',
    url: 'https://hooks.zapier.com/hooks/catch/123/abc',
    description: 'Zapier → hoja de cálculo',
    events: ['escalation.created'],
    status: 'disabled',
    disabledReason: 'failures',
    disabledAt: hoursAgo(5),
    secretPrefix: 'whsec_b40f6d13',
    consecutiveFailures: 20,
    lastSuccessAt: daysAgo(2),
    lastFailureAt: hoursAgo(5),
    createdAt: daysAgo(60),
    updatedAt: hoursAgo(5),
  },
]

const delivery = (endpointId: string, patch: Partial<WebhookDelivery>): WebhookDelivery => ({
  id: uuid(),
  endpointId,
  eventId: uuid(),
  eventType: 'lead.created',
  status: 'succeeded',
  attempts: 1,
  responseStatus: 200,
  durationMs: 120,
  lastError: null,
  nextAttemptAt: null,
  lastAttemptAt: minutesAgo(12),
  completedAt: minutesAgo(12),
  isTest: false,
  payloadAvailable: true,
  createdAt: minutesAgo(12),
  ...patch,
})

const deliveries: WebhookDelivery[] = [
  delivery('f0a1b2c3-1d2e-4f3a-8b4c-5d6e7f8a9b01', {}),
  delivery('f0a1b2c3-1d2e-4f3a-8b4c-5d6e7f8a9b01', {
    eventType: 'appointment.created',
    status: 'retrying',
    attempts: 2,
    responseStatus: 503,
    durationMs: 870,
    lastError: 'El destino respondió HTTP 503',
    nextAttemptAt: minutesAgo(-3),
    completedAt: null,
    createdAt: minutesAgo(20),
  }),
  delivery('f0a1b2c3-1d2e-4f3a-8b4c-5d6e7f8a9b01', {
    eventType: 'lead.status_changed',
    status: 'dead',
    attempts: 8,
    responseStatus: null,
    durationMs: 10_000,
    lastError: 'Tiempo de espera agotado',
    createdAt: daysAgo(3),
  }),
  delivery('f0a1b2c3-2e3f-4a4b-9c5d-6e7f8a9b0c02', {
    eventType: 'escalation.created',
    status: 'dead',
    attempts: 8,
    responseStatus: 410,
    lastError: 'El destino respondió HTTP 410',
    createdAt: hoursAgo(6),
  }),
]

const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

const find = (id: unknown) => endpoints.find((e) => e.id === String(id))

export const webhookHandlers: HttpHandler[] = [
  http.get(v1('/webhook-endpoints'), async () => {
    await delay(250)
    return requireAdmin() ?? json({ items: endpoints })
  }),

  http.post(v1('/webhook-endpoints'), async ({ request }) => {
    await delay(450)
    const denied = requireAdmin()
    if (denied) return denied
    const parsed = webhookEndpointCreateSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    if (!parsed.data.url.startsWith('https://'))
      return apiError(400, 'VALIDATION_ERROR', 'La URL debe usar https://')
    const hex = randomHex(32)
    const now = new Date().toISOString()
    const e: WebhookEndpoint = {
      id: uuid(),
      url: parsed.data.url,
      description: parsed.data.description ?? null,
      events: parsed.data.events,
      status: 'active',
      disabledReason: null,
      disabledAt: null,
      secretPrefix: `whsec_${hex.slice(0, 8)}`,
      consecutiveFailures: 0,
      lastSuccessAt: null,
      lastFailureAt: null,
      createdAt: now,
      updatedAt: now,
    }
    endpoints.unshift(e)
    return json({ ...e, secret: `whsec_${hex}` }, 201)
  }),

  http.patch(v1('/webhook-endpoints/:id'), async ({ params, request }) => {
    await delay(350)
    const denied = requireAdmin()
    if (denied) return denied
    const e = find(params.id)
    if (!e) return apiError(404, 'NOT_FOUND', 'Recurso no encontrado')
    const parsed = webhookEndpointUpdateSchema.safeParse(await request.json())
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Datos inválidos')
    const v = parsed.data
    if (v.url !== undefined) e.url = v.url
    if (v.description !== undefined) e.description = v.description ?? null
    if (v.events !== undefined) e.events = v.events
    if (v.enabled === true) {
      Object.assign(e, { status: 'active', disabledReason: null, disabledAt: null })
      e.consecutiveFailures = 0
    }
    if (v.enabled === false) {
      Object.assign(e, { status: 'disabled', disabledReason: 'manual' })
      e.disabledAt = new Date().toISOString()
    }
    e.updatedAt = new Date().toISOString()
    return json(e)
  }),

  http.delete(v1('/webhook-endpoints/:id'), async ({ params }) => {
    await delay(300)
    const denied = requireAdmin()
    if (denied) return denied
    const i = endpoints.findIndex((x) => x.id === String(params.id))
    if (i < 0) return apiError(404, 'NOT_FOUND', 'Recurso no encontrado')
    endpoints.splice(i, 1)
    return json({ id: String(params.id), deleted: true as const })
  }),

  http.post(v1('/webhook-endpoints/:id/rotate-secret'), async ({ params }) => {
    await delay(400)
    const denied = requireAdmin()
    if (denied) return denied
    const e = find(params.id)
    if (!e) return apiError(404, 'NOT_FOUND', 'Recurso no encontrado')
    const hex = randomHex(32)
    e.secretPrefix = `whsec_${hex.slice(0, 8)}`
    return json({ ...e, secret: `whsec_${hex}` })
  }),

  http.post(v1('/webhook-endpoints/:id/test'), async ({ params }) => {
    await delay(700)
    const denied = requireAdmin()
    if (denied) return denied
    const e = find(params.id)
    if (!e) return apiError(404, 'NOT_FOUND', 'Recurso no encontrado')
    const d = delivery(e.id, {
      eventType: WEBHOOK_TEST_EVENT,
      isTest: true,
      createdAt: new Date().toISOString(),
      durationMs: 180,
    })
    deliveries.unshift(d)
    return json(d)
  }),

  http.get(v1('/webhook-endpoints/:id/deliveries'), async ({ params, request }) => {
    await delay(250)
    const denied = requireAdmin()
    if (denied) return denied
    const url = new URL(request.url)
    const status = url.searchParams.get('status')
    const items = deliveries.filter(
      (d) => d.endpointId === String(params.id) && (!status || d.status === status),
    )
    return json({ items, total: items.length, page: 1, pageSize: 20, totalPages: 1 })
  }),

  http.post(v1('/webhook-endpoints/:id/deliveries/:deliveryId/retry'), async ({ params }) => {
    await delay(300)
    const denied = requireAdmin()
    if (denied) return denied
    const d = deliveries.find((x) => x.id === String(params.deliveryId))
    if (!d) return apiError(404, 'NOT_FOUND', 'Recurso no encontrado')
    Object.assign(d, { status: 'pending', attempts: 0, lastError: null, completedAt: null })
    return json(d)
  }),
]
