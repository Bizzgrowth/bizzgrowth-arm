import {
  DATA_REQUEST_CHANNELS,
  DATA_REQUEST_KINDS,
  DATA_REQUEST_ORIGINS,
  DATA_REQUEST_STATUSES,
  DATA_REQUEST_TOPICS,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { check, date, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { escalations } from './appointments'
import { id, inList, timestamps } from './common'
import { leads } from './leads'
import { tenants, users } from './tenants'

/**
 * SOLICITUDES DE LOS TITULARES (Ley 1581 arts. 14–15): consultas y reclamos con su fecha de
 * recibo y su vencimiento en días hábiles colombianos. Mientras está abierta, el lead muestra la
 * leyenda "reclamo/consulta en trámite". `lead_id` se anula si el lead se suprime y la solicitud
 * queda como prueba del trámite (sin datos personales: las notas se borran al suprimir);
 * `subject_ref` conserva el id original (sin FK) para relacionarla con la evidencia de
 * autorizaciones (`consent_records.subject_id`).
 */
export const dataSubjectRequests = pgTable(
  'data_subject_requests',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    subjectRef: uuid('subject_ref').notNull(),
    kind: text('kind').notNull(),
    topic: text('topic').notNull(),
    channel: text('channel').notNull(),
    origin: text('origin').notNull().default('panel'),
    status: text('status').notNull().default('open'),
    receivedOn: date('received_on', { mode: 'string' }).notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    extendedAt: timestamp('extended_at', { withTimezone: true }),
    extensionReason: text('extension_reason'),
    notes: text('notes'),
    resolution: text('resolution'),
    escalationId: uuid('escalation_id').references(() => escalations.id, {
      onDelete: 'set null',
    }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check('data_subject_requests_kind_check', inList('kind', DATA_REQUEST_KINDS)),
    check('data_subject_requests_topic_check', inList('topic', DATA_REQUEST_TOPICS)),
    check('data_subject_requests_channel_check', inList('channel', DATA_REQUEST_CHANNELS)),
    check('data_subject_requests_origin_check', inList('origin', DATA_REQUEST_ORIGINS)),
    check('data_subject_requests_status_check', inList('status', DATA_REQUEST_STATUSES)),
    check('data_subject_requests_due_check', sql`due_on >= received_on`),
    check('data_subject_requests_closed_check', sql`(status = 'closed') = (closed_at IS NOT NULL)`),
    index('idx_data_subject_requests_open').on(t.tenantId, t.dueOn).where(sql`status = 'open'`),
    index('idx_data_subject_requests_lead').on(t.leadId),
    index('idx_data_subject_requests_tenant_created').on(t.tenantId, t.createdAt),
  ],
)
