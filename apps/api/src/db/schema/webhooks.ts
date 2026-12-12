import {
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_DISABLED_REASONS,
  WEBHOOK_ENDPOINT_STATUSES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, emptyTextArray, id, inList, timestamps } from './common'
import { tenants, users } from './tenants'

/**
 * Webhooks salientes: destinos HTTP del cliente que reciben los eventos de dominio de
 * su inmobiliaria, firmados con HMAC-SHA256. El secreto se guarda CIFRADO (AES-256-GCM,
 * `deps.cipher`, AAD = `<tenant>:webhook_endpoint:<id>`) porque hace falta para firmar; tras
 * rotar, el anterior firma también durante 24 h. RLS: solo admin (como las API keys).
 */
export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    description: text('description'),
    events: text('events').array().notNull().default(emptyTextArray),
    status: text('status').notNull().default('active'),
    disabledReason: text('disabled_reason'),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    secretEncrypted: text('secret_encrypted').notNull(),
    secretPrefix: text('secret_prefix').notNull(),
    previousSecretEncrypted: text('previous_secret_encrypted'),
    previousSecretExpiresAt: timestamp('previous_secret_expires_at', { withTimezone: true }),
    /** Intentos fallidos seguidos (se reinicia con una entrega exitosa). */
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    /** Primer fallo de la racha actual (para desactivar solo si falla de forma sostenida). */
    failingSince: timestamp('failing_since', { withTimezone: true }),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastFailureAt: timestamp('last_failure_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    check('webhook_endpoints_status_check', inList('status', WEBHOOK_ENDPOINT_STATUSES)),
    check(
      'webhook_endpoints_disabled_reason_check',
      sql`disabled_reason IS NULL OR ${inList('disabled_reason', WEBHOOK_DISABLED_REASONS)}`,
    ),
    check('webhook_endpoints_url_len_check', sql`char_length(url) <= 2000`),
    index('idx_webhook_endpoints_tenant_status').on(t.tenantId, t.status),
  ],
)

/**
 * Entregas de un evento a un endpoint (una fila por evento y endpoint; los reintentos
 * actualizan la misma). `payload` = cuerpo enviado: se borra a los
 * `WEBHOOK_PAYLOAD_RETENTION_DAYS` días y la fila a los `WEBHOOK_DELIVERY_RETENTION_DAYS`.
 * No se guarda el cuerpo de la respuesta del cliente.
 */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    /** Id del evento (outbox) o `test_<uuid>` para "Enviar prueba". */
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload'),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow(),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    responseStatus: integer('response_status'),
    durationMs: integer('duration_ms'),
    lastError: text('last_error'),
    isTest: boolean('is_test').notNull().default(false),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('webhook_deliveries_status_check', inList('status', WEBHOOK_DELIVERY_STATUSES)),
    unique('webhook_deliveries_endpoint_event_key').on(t.endpointId, t.eventId),
    index('idx_webhook_deliveries_due')
      .on(t.nextAttemptAt)
      .where(sql`status IN ('pending', 'retrying')`),
    index('idx_webhook_deliveries_endpoint_created').on(t.endpointId, t.createdAt.desc()),
    index('idx_webhook_deliveries_tenant_created').on(t.tenantId, t.createdAt),
  ],
)
