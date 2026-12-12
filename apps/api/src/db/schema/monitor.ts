import { DASHBOARD_CHAT_ROLES } from '@inmobiliaria/contracts'
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, inList } from './common'
import { leads } from './leads'
import { tenants, users } from './tenants'

/** Traza por paso del pipeline de mensajes. v2: `tenant_id` con FK y RLS. */
export const monitorProcessLogs = pgTable(
  'monitor_process_logs',
  {
    id: id(),
    loggedAt: timestamp('logged_at', { withTimezone: true }).notNull().defaultNow(),
    /** Nulo solo si el evento ocurre antes de resolver el tenant (webhook desconocido). */
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    phone: text('phone'),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    whatsappMsgId: text('whatsapp_msg_id'),
    step: text('step'),
    status: text('status'),
    durationMs: integer('duration_ms'),
    details: jsonb('details'),
  },
  (t) => [
    index('idx_monitor_process_logs_phone').on(t.phone, t.loggedAt.desc()),
    // incluye `id` (desempate del listado) y `logged_at` solo para la purga por antigüedad.
    index('idx_monitor_process_logs_tenant').on(
      t.tenantId,
      t.loggedAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    index('idx_monitor_process_logs_logged').on(t.loggedAt),
  ],
)

/** Corridas de pruebas del monitor. v2: `tenant_id` (nulo = corrida global de sistema). */
export const monitorTestRuns = pgTable(
  'monitor_test_runs',
  {
    id: id(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    status: text('status'),
    triggeredBy: text('triggered_by'),
    totalTests: integer('total_tests'),
    passedTests: integer('passed_tests'),
    failedTests: integer('failed_tests'),
    durationMs: integer('duration_ms'),
    results: jsonb('results'),
  },
  (t) => [index('idx_monitor_test_runs_tenant_started').on(t.tenantId, t.startedAt.desc())],
)

/** Historial del chat IA del dashboard (text-to-SQL), aislado por tenant **y** usuario. */
export const dashboardChatMessages = pgTable(
  'dashboard_chat_messages',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    sqlQuery: text('sql_query'),
    createdAt: createdAt(),
  },
  (t) => [
    check('dashboard_chat_messages_role_check', inList('role', DASHBOARD_CHAT_ROLES)),
    index('idx_dashboard_chat_tenant_user').on(t.tenantId, t.userId, t.createdAt.desc()),
  ],
)
