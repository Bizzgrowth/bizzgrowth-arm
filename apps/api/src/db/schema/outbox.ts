import { sql } from 'drizzle-orm'
import { index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from './common'
import { tenants } from './tenants'

/**
 * Outbox transaccional de eventos de dominio.
 *  - Los módulos de negocio insertan aquí (`emitDomainEvent(tx, …)`) dentro de la MISMA
 *    transacción del cambio: si la transacción se revierte, el evento no existe.
 *  - El worker de integraciones (rol app_admin) lo consume y ejecuta los manejadores
 *    (notificaciones WhatsApp/correo, etc.), con reintentos y backoff.
 * Así ningún efecto externo se pierde si el proceso cae entre el commit y el envío.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    attempts: integer('attempts').notNull().default(0),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    lastError: text('last_error'),
    /** Agotó los reintentos (dead-letter): ya no se procesa; queda para diagnóstico. */
    deadAt: timestamp('dead_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_outbox_pending').on(t.availableAt).where(sql`${t.processedAt} IS NULL`),
    index('idx_outbox_tenant_created').on(t.tenantId, t.createdAt.desc()),
    // purga por antigüedad del mantenimiento (entre tenants).
    index('idx_outbox_created').on(t.createdAt),
  ],
)
