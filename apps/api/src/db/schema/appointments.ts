import {
  APPOINTMENT_CANCELLED_BY,
  APPOINTMENT_CHANGE_KINDS,
  APPOINTMENT_CHANGE_SOURCES,
  APPOINTMENT_STATUSES,
  CLIENT_CONFIRMATION_STATES,
  ESCALATION_CATEGORIES,
  ESCALATION_ORIGINS,
  ESCALATION_PRIORITIES,
  ESCALATION_STATUSES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, id, inList, timestamps } from './common'
import { conversations, leads } from './leads'
import { owners, properties } from './properties'
import { tenants, users } from './tenants'

export const appointments = pgTable(
  'appointments',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    propertyId: uuid('property_id').references(() => properties.id, { onDelete: 'set null' }),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    status: text('status').notNull().default('scheduled'),
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    reminderSent: boolean('reminder_sent').notNull().default(false),
    reminder24hSent: boolean('reminder_24h_sent').notNull().default(false),
    reminder1hSent: boolean('reminder_1h_sent').notNull().default(false),
    /** Token de aprobación del propietario (secreto: excluido del rol de reportes). */
    approvalToken: uuid('approval_token'),
    ownerNotifiedAt: timestamp('owner_notified_at', { withTimezone: true }),
    /*
     * (agenda): margen tras la visita para el asesor (traslado). `visit_range` y
     * `advisor_range` (TSTZRANGE, fuera de Drizzle) los llena un trigger y los usan las
     * restricciones EXCLUDE "un cupo, una cita" (migración 0326). `slot_enforced=false` solo en
     * los solapes heredados que el equipo debe resolver.
     */
    bufferMinutes: smallint('buffer_minutes').notNull().default(0),
    slotEnforced: boolean('slot_enforced').notNull().default(true),
    rescheduledCount: smallint('rescheduled_count').notNull().default(0),
    rescheduledAt: timestamp('rescheduled_at', { withTimezone: true }),
    cancelledBy: text('cancelled_by'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    /** Cancelada con menos horas que `late_cancel_hours` del nodo (aviso interno). */
    cancelledLate: boolean('cancelled_late').notNull().default(false),
    /** respuesta SÍ/NO al recordatorio de 24 h. */
    clientConfirmation: text('client_confirmation').notNull().default('not_requested'),
    clientConfirmationAt: timestamp('client_confirmation_at', { withTimezone: true }),
    confirmationRequestedAt: timestamp('confirmation_requested_at', { withTimezone: true }),
    /** avisos proactivos al cliente sobre ESTA cita (tope 3, reclamo atómico). */
    clientNoticesSent: smallint('client_notices_sent').notNull().default(0),
    /** No-show: cuándo se preguntó al asesor "¿se realizó la visita?" (una sola vez). */
    outcomeRequestedAt: timestamp('outcome_requested_at', { withTimezone: true }),
    /*
     * último cambio que avisa al equipo (creada, reprogramada o cancelada), quién y por qué
     * vía. Lo escribe SOLO el trigger `trg_appointments_last_change` (0361) con el contexto de la
     * transacción (`app.user_id`, `app.actor`): ningún camino de la API lo fija a mano.
     */
    lastChangeAt: timestamp('last_change_at', { withTimezone: true }),
    lastChangeKind: text('last_change_kind'),
    lastChangeSource: text('last_change_source'),
    lastChangeUserId: uuid('last_change_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  (t) => [
    check('appointments_status_check', inList('status', APPOINTMENT_STATUSES)),
    check('appointments_duration_check', sql`duration_minutes > 0`),
    check('appointments_buffer_check', sql`buffer_minutes >= 0 AND buffer_minutes <= 240`),
    check(
      'appointments_cancelled_by_check',
      sql`cancelled_by IS NULL OR ${inList('cancelled_by', APPOINTMENT_CANCELLED_BY)}`,
    ),
    check(
      'appointments_client_confirmation_check',
      inList('client_confirmation', CLIENT_CONFIRMATION_STATES),
    ),
    check('appointments_counters_check', sql`rescheduled_count >= 0 AND client_notices_sent >= 0`),
    check(
      'appointments_last_change_kind_check',
      sql`last_change_kind IS NULL OR ${inList('last_change_kind', APPOINTMENT_CHANGE_KINDS)}`,
    ),
    check(
      'appointments_last_change_source_check',
      sql`last_change_source IS NULL OR ${inList('last_change_source', APPOINTMENT_CHANGE_SOURCES)}`,
    ),
    uniqueIndex('idx_appointments_approval_token')
      .on(t.approvalToken)
      .where(sql`approval_token IS NOT NULL`),
    index('idx_appointments_assigned_to').on(t.assignedTo),
    index('idx_appointments_lead_id').on(t.leadId),
    index('idx_appointments_scheduled_at').on(t.scheduledAt),
    index('idx_appointments_week').on(t.tenantId, t.scheduledAt, t.status),
    // listado (orden por fecha y desempate por id, en ambos sentidos) y actividad reciente.
    index('idx_appointments_tenant_scheduled').on(t.tenantId, t.scheduledAt, t.id),
    index('idx_appointments_tenant_created').on(
      t.tenantId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    // citas nuevas por persona (cambios posteriores a su marca «visto hasta»).
    index('idx_appointments_tenant_last_change')
      .on(t.tenantId, t.lastChangeAt.desc())
      .where(sql`last_change_at IS NOT NULL`),
    // job de no-show (citas pasadas sin resultado ni pregunta al asesor).
    index('idx_appointments_outcome_pending')
      .on(t.scheduledAt)
      .where(sql`status IN ('scheduled', 'confirmed') AND outcome_requested_at IS NULL`),
  ],
)

/**
 * Escalaciones a humano. Corrige v1: `priority` por defecto 'normal' (v1 'medium' violaba
 * su propio CHECK). `ticket_number` 'ESC-00001' por tenant vía `tenant_counters`.
 */
export const escalations = pgTable(
  'escalations',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    ticketNumber: text('ticket_number'),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    propertyId: uuid('property_id').references(() => properties.id, { onDelete: 'set null' }),
    providerId: uuid('provider_id').references(() => owners.id, { onDelete: 'set null' }),
    reason: text('reason').notNull(),
    reasonDetail: text('reason_detail'),
    problemCategory: text('problem_category'),
    priority: text('priority').notNull().default('normal'),
    status: text('status').notNull().default('open'),
    origin: text('origin').notNull().default('manual'),
    reporterName: text('reporter_name'),
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    resolutionNotes: text('resolution_notes'),
    history: jsonb('history').notNull().default([]),
    ...timestamps(),
  },
  (t) => [
    check('escalations_origin_check', inList('origin', ESCALATION_ORIGINS)),
    check('escalations_priority_check', inList('priority', ESCALATION_PRIORITIES)),
    check(
      'escalations_problem_category_check',
      sql`problem_category IS NULL OR ${inList('problem_category', ESCALATION_CATEGORIES)}`,
    ),
    check('escalations_status_check', inList('status', ESCALATION_STATUSES)),
    unique('escalations_tenant_ticket_key').on(t.tenantId, t.ticketNumber),
    /** Deduplicación atómica: una sola escalación abierta por (tenant, lead, motivo). */
    uniqueIndex('idx_escalations_unique_open')
      .on(t.tenantId, t.leadId, t.reason)
      .where(sql`status IN ('open', 'in_progress')`),
    index('idx_escalations_status_tenant').on(t.tenantId, t.status, t.createdAt),
    index('idx_escalations_assigned_to').on(t.assignedTo),
    index('idx_escalations_property_id').on(t.propertyId),
    // listado por fecha (con desempate por id) y búsquedas por lead (ficha, conteos).
    index('idx_escalations_tenant_created').on(
      t.tenantId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    index('idx_escalations_lead_id').on(t.leadId),
  ],
)

/** Adjuntos (imágenes/archivos) de escalaciones — bug E-1. */
export const escalationAttachments = pgTable(
  'escalation_attachments',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    escalationId: uuid('escalation_id')
      .notNull()
      .references(() => escalations.id, { onDelete: 'cascade' }),
    fileUrl: text('file_url').notNull(),
    mimeType: text('mime_type'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    check('escalation_attachments_size_check', sql`size_bytes IS NULL OR size_bytes >= 0`),
    index('idx_escalation_attachments_escalation').on(t.escalationId),
  ],
)

/**
 * Consultas de disponibilidad enviadas al asesor (plantilla `consulta_disponibilidad`) cuando
 * el bot no encuentra horarios para visitar una propiedad: como mucho UNA por propiedad y día
 * (clave única); el envío va por el outbox (`availability.inquiry_requested`).
 */
export const availabilityInquiries = pgTable(
  'availability_inquiries',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    /** Día (zona del tenant) de la consulta. */
    inquiryDate: date('inquiry_date', { mode: 'string' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('availability_inquiries_property_day_key').on(t.tenantId, t.propertyId, t.inquiryDate),
  ],
)
