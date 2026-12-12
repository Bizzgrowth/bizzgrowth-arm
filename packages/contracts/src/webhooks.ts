import { z } from 'zod'
import {
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  optionalText,
  paginationQuerySchema,
  uuidSchema,
} from './common'

/*
 * Webhooks SALIENTES de la API pública: la plataforma avisa a los sistemas del cliente
 * cuando ocurre algo en su inmobiliaria (lead nuevo, cita confirmada, escalación…).
 *
 *   GET    /v1/webhook-endpoints                                   → { items: WebhookEndpoint[] }
 *   POST   /v1/webhook-endpoints                 WebhookEndpointCreateInput → 201 WebhookEndpointCreated (secreto UNA vez)
 *   GET    /v1/webhook-endpoints/:id                               → WebhookEndpoint
 *   PATCH  /v1/webhook-endpoints/:id             WebhookEndpointUpdateInput → WebhookEndpoint
 *   DELETE /v1/webhook-endpoints/:id                               → Deleted
 *   POST   /v1/webhook-endpoints/:id/rotate-secret                 → WebhookEndpointCreated (secreto nuevo UNA vez)
 *   POST   /v1/webhook-endpoints/:id/test                          → WebhookDelivery (envío de prueba inmediato)
 *   GET    /v1/webhook-endpoints/:id/deliveries?status=&page=      → Paginated<WebhookDelivery>
 *   POST   /v1/webhook-endpoints/:id/deliveries/:deliveryId/retry  → WebhookDelivery (reenvía)
 * Todo solo admin (`api_keys:manage`); las API keys NO administran webhooks.
 *
 * Seguridad del destino (SSRF): URL https (http solo en desarrollo con una variable explícita),
 * sin credenciales en la URL, y el host debe resolver SOLO a direcciones públicas (nada de
 * loopback, redes privadas, link-local, CGNAT ni metadatos de nube). Se valida al guardar y se
 * vuelve a resolver y validar en CADA envío (la conexión usa la IP validada).
 *
 * Firma: cabecera `X-Inmo-Signature: t=<unix>,v1=<hex>` con
 * `hex = HMAC-SHA256(secreto, "<t>.<cuerpo crudo>")`. Tras rotar, durante 24 h se envían dos
 * `v1=` (secreto nuevo y anterior). El receptor debe rechazar `t` con más de
 * `WEBHOOK_SIGNATURE_TOLERANCE_SECONDS` de diferencia (repetición). Ver docs/arquitectura/API.md §11.
 */

/** Eventos de dominio que se pueden suscribir (los del outbox; el resto es interno). */
export const WEBHOOK_EVENT_TYPES = [
  'lead.created',
  'lead.status_changed',
  'lead.bot_paused',
  'lead.bot_unpaused',
  'appointment.created',
  'appointment.confirmed',
  'appointment.cancelled',
  'appointment.completed',
  'appointment.no_show',
  'appointment.rescheduled',
  'appointment.escalated',
  'escalation.created',
  'escalation.assigned',
  'escalation.resolved',
  'property.deactivated',
] as const
export const webhookEventTypeSchema = z.enum(WEBHOOK_EVENT_TYPES)
export type WebhookEventType = z.infer<typeof webhookEventTypeSchema>

/** Tipo del envío de prueba ("Enviar prueba"); no se puede suscribir. */
export const WEBHOOK_TEST_EVENT = 'webhook.test' as const

export const WEBHOOK_EVENT_LABELS: Record<WebhookEventType, string> = {
  'lead.created': 'Lead nuevo',
  'lead.status_changed': 'Lead cambió de etapa',
  'lead.bot_paused': 'Empleado IA en pausa para un lead',
  'lead.bot_unpaused': 'Empleado IA reactivado para un lead',
  'appointment.created': 'Cita agendada',
  'appointment.confirmed': 'Cita confirmada',
  'appointment.cancelled': 'Cita cancelada',
  'appointment.completed': 'Cita realizada',
  'appointment.no_show': 'Cliente no asistió',
  'appointment.rescheduled': 'Cita reprogramada',
  'appointment.escalated': 'Cita escalada a un asesor',
  'escalation.created': 'Escalación nueva',
  'escalation.assigned': 'Escalación asignada',
  'escalation.resolved': 'Escalación resuelta',
  'property.deactivated': 'Propiedad desactivada',
}

/** Agrupación para la UI y la documentación. */
export const WEBHOOK_EVENT_GROUPS: readonly {
  label: string
  events: readonly WebhookEventType[]
}[] = [
  {
    label: 'Leads',
    events: ['lead.created', 'lead.status_changed', 'lead.bot_paused', 'lead.bot_unpaused'],
  },
  {
    label: 'Citas',
    events: [
      'appointment.created',
      'appointment.confirmed',
      'appointment.cancelled',
      'appointment.completed',
      'appointment.no_show',
      'appointment.rescheduled',
      'appointment.escalated',
    ],
  },
  {
    label: 'Escalaciones',
    events: ['escalation.created', 'escalation.assigned', 'escalation.resolved'],
  },
  { label: 'Propiedades', events: ['property.deactivated'] },
]

/** `data` de cada evento: solo identificadores y datos mínimos (consultar el resto por la API). */
export const WEBHOOK_EVENT_DATA_EXAMPLES: Record<WebhookEventType, Record<string, unknown>> = {
  'lead.created': { leadId: '<uuid>', source: 'whatsapp', overPlan: false },
  'lead.status_changed': { leadId: '<uuid>', from: 'new', to: 'qualified' },
  'lead.bot_paused': { leadId: '<uuid>', conversationId: '<uuid>', reason: 'escalation' },
  'lead.bot_unpaused': { leadId: '<uuid>', conversationId: '<uuid>' },
  'appointment.created': { appointmentId: '<uuid>', requiresApproval: false, source: 'bot' },
  'appointment.confirmed': { appointmentId: '<uuid>', by: 'agent' },
  'appointment.cancelled': { appointmentId: '<uuid>', by: 'client', reason: 'Viaje' },
  'appointment.completed': { appointmentId: '<uuid>' },
  'appointment.no_show': { appointmentId: '<uuid>' },
  'appointment.rescheduled': {
    appointmentId: '<uuid>',
    previousScheduledAt: '2026-11-10T15:00:00.000Z',
    requiresApproval: false,
  },
  'appointment.escalated': { appointmentId: '<uuid>', reason: 'Pide negociar el precio' },
  'escalation.created': { escalationId: '<uuid>', deduplicated: false },
  'escalation.assigned': { escalationId: '<uuid>', assignedTo: '<uuid>' },
  'escalation.resolved': { escalationId: '<uuid>', unpauseBot: true },
  'property.deactivated': { propertyId: '<uuid>', reason: 'owner_unavailable' },
}

export const WEBHOOK_SIGNATURE_HEADER = 'X-Inmo-Signature'
export const WEBHOOK_EVENT_HEADER = 'X-Inmo-Event'
export const WEBHOOK_EVENT_ID_HEADER = 'X-Inmo-Event-Id'
export const WEBHOOK_DELIVERY_HEADER = 'X-Inmo-Delivery'
/** Diferencia máxima recomendada entre `t` y el reloj del receptor (anti-repetición). */
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300
/** Horas que el secreto anterior sigue firmando tras una rotación. */
export const WEBHOOK_PREVIOUS_SECRET_HOURS = 24

export const WEBHOOK_SECRET_PREFIX = 'whsec_'
export const WEBHOOK_SECRET_RE = /^whsec_[0-9a-f]{64}$/

/** Máximo de endpoints por inmobiliaria. */
export const WEBHOOK_MAX_ENDPOINTS = 10

/** Cuerpo JSON que recibe el sistema del cliente. */
export const webhookEventSchema = z.object({
  /** Id del evento: igual en todos los reintentos (deduplicar con él). */
  id: z.string(),
  type: z.union([webhookEventTypeSchema, z.literal(WEBHOOK_TEST_EVENT)]),
  createdAt: isoDateTimeSchema,
  tenantId: uuidSchema,
  data: z.record(z.string(), z.unknown()),
})
export type WebhookEvent = z.infer<typeof webhookEventSchema>

const urlField = z
  .string()
  .trim()
  .min(1, 'Escribe la URL del endpoint')
  .max(2000, 'Máximo 2000 caracteres')
  .regex(/^https?:\/\/[^\s/?#]+[^\s]*$/i, 'Escribe una URL completa (https://…)')

const eventsField = z
  .array(webhookEventTypeSchema)
  .min(1, 'Elige al menos un evento')
  .transform((v) => [...new Set(v)])

export const webhookEndpointCreateSchema = z.object({
  url: urlField,
  description: optionalText(200),
  events: eventsField,
})
export type WebhookEndpointCreateInput = z.infer<typeof webhookEndpointCreateSchema>

export const webhookEndpointUpdateSchema = z
  .object({
    url: urlField,
    description: optionalText(200),
    events: eventsField,
    /** false = desactivar a mano; true = reactivar (también tras la desactivación automática). */
    enabled: z.boolean(),
  })
  .partial()
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type WebhookEndpointUpdateInput = z.infer<typeof webhookEndpointUpdateSchema>

export const WEBHOOK_ENDPOINT_STATUSES = ['active', 'disabled'] as const
export const WEBHOOK_DISABLED_REASONS = ['manual', 'failures'] as const

export const webhookEndpointSchema = z.object({
  id: uuidSchema,
  url: z.string(),
  description: z.string().nullable(),
  events: z.array(webhookEventTypeSchema),
  status: z.enum(WEBHOOK_ENDPOINT_STATUSES),
  /** `failures` = desactivado automáticamente tras fallos consecutivos. */
  disabledReason: z.enum(WEBHOOK_DISABLED_REASONS).nullable(),
  disabledAt: isoDateTimeSchema.nullable(),
  /** `whsec_<8 hex>…` para reconocer el secreto sin mostrarlo. */
  secretPrefix: z.string(),
  consecutiveFailures: z.number().int().nonnegative(),
  lastSuccessAt: isoDateTimeSchema.nullable(),
  lastFailureAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type WebhookEndpoint = z.infer<typeof webhookEndpointSchema>

export const webhookEndpointCreatedSchema = webhookEndpointSchema.extend({
  /** Secreto de firma en claro: solo en esta respuesta. */
  secret: z.string().regex(WEBHOOK_SECRET_RE),
})
export type WebhookEndpointCreated = z.infer<typeof webhookEndpointCreatedSchema>

/**
 * Estado de una entrega: `pending` (en cola), `retrying` (falló, hay reintento programado),
 * `succeeded` (2xx) y `dead` (agotó los reintentos o el endpoint se desactivó: dead-letter).
 */
export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'retrying', 'succeeded', 'dead'] as const
export const webhookDeliveryStatusSchema = z.enum(WEBHOOK_DELIVERY_STATUSES)
export type WebhookDeliveryStatus = z.infer<typeof webhookDeliveryStatusSchema>

export const webhookDeliverySchema = z.object({
  id: uuidSchema,
  endpointId: uuidSchema,
  eventId: z.string(),
  eventType: z.string(),
  status: webhookDeliveryStatusSchema,
  attempts: z.number().int().nonnegative(),
  /** Código HTTP de la última respuesta (null = sin respuesta: red, tiempo o destino bloqueado). */
  responseStatus: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  /** Motivo del último fallo, sin datos sensibles. */
  lastError: z.string().nullable(),
  nextAttemptAt: isoDateTimeSchema.nullable(),
  lastAttemptAt: isoDateTimeSchema.nullable(),
  completedAt: isoDateTimeSchema.nullable(),
  isTest: z.boolean(),
  /** El cuerpo sigue guardado (se borra a los N días): se puede reenviar. */
  payloadAvailable: z.boolean(),
  createdAt: isoDateTimeSchema,
})
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>

export const webhookDeliveryListQuerySchema = paginationQuerySchema.extend({
  status: webhookDeliveryStatusSchema.optional(),
})
export type WebhookDeliveryListQuery = z.infer<typeof webhookDeliveryListQuerySchema>

export const webhookDeliveryParamSchema = z.object({ id: uuidSchema, deliveryId: uuidSchema })

export const WEBHOOK_DELIVERY_STATUS_LABELS: Record<WebhookDeliveryStatus, string> = {
  pending: 'En cola',
  retrying: 'Reintentando',
  succeeded: 'Entregado',
  dead: 'Fallido',
}
