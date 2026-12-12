import { LEAD_CLOSE_SUGGESTION_STATUSES, LEAD_CLOSING_STATUSES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { id, inList, timestamps } from './common'
import { conversations, leads, messages } from './leads'
import { tenants, users } from './tenants'

/**
 * (SEC-28): sugerencias de cierre del asistente. El bot NUNCA pone `won`/`lost`: deja aquí
 * la sugerencia con la evidencia (último mensaje real del cliente, guardado por la API) y el
 * equipo la confirma (el lead pasa al estado sugerido) o la descarta desde el panel. Una sola
 * pendiente por lead: una nueva sugerencia reemplaza a la anterior.
 */
export const leadCloseSuggestions = pgTable(
  'lead_close_suggestions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    suggestedStatus: text('suggested_status').notNull(),
    /** Explicación del asistente (texto del modelo; no es prueba por sí sola). */
    reason: text('reason'),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    evidenceMessageId: uuid('evidence_message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    /** Copia del último mensaje del cliente al sugerir (sobrevive aunque se borre el mensaje). */
    evidenceText: text('evidence_text'),
    evidenceAt: timestamp('evidence_at', { withTimezone: true }),
    status: text('status').notNull().default('pending'),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check('lead_close_suggestions_status_check', inList('suggested_status', LEAD_CLOSING_STATUSES)),
    check('lead_close_suggestions_state_check', inList('status', LEAD_CLOSE_SUGGESTION_STATUSES)),
    check(
      'lead_close_suggestions_resolved_check',
      sql`(status = 'pending') = (resolved_at IS NULL)`,
    ),
    uniqueIndex('idx_lead_close_suggestions_pending').on(t.leadId).where(sql`status = 'pending'`),
    index('idx_lead_close_suggestions_tenant_status').on(t.tenantId, t.status),
  ],
)
