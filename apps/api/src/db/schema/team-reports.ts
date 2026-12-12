import { LEAD_INTEREST_SIGNALS, PROPERTY_TYPES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, id, inList, timestamps } from './common'
import { conversations, leads } from './leads'
import { tenants, users } from './tenants'

/*
 * AVISOS AL EQUIPO (`modules/team-reports`, docs/arquitectura/AVISOS-AL-EQUIPO.md).
 *  - `team_report_settings`: configuración por inmobiliaria (sin fila = todo apagado). `config`
 *    es el documento `TeamReportSettings` de contracts (se valida al leer y al guardar).
 *  - `team_report_sends`: lo ya enviado, para no repetir: resumen diario `daily` con la fecha
 *    local como clave (único) y cliente caliente `hot_lead` con el lead como clave (se vuelve a
 *    reclamar pasadas 24 h: `sent_at`).
 *  - `assistant_property_searches`: búsquedas del Empleado IA (solo criterios estructurados, el
 *    total de resultados y la conversación; sin texto libre ni datos personales) para el reporte
 *    de demanda insatisfecha.
 *  - `lead_signals`: señales de interés que marca la IA (crédito/financiación, pidió visita).
 */

export const teamReportSettings = pgTable('team_report_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  config: jsonb('config').notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps(),
})

export const TEAM_REPORT_SEND_KINDS = ['daily', 'hot_lead'] as const

export const teamReportSends = pgTable(
  'team_report_sends',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** `daily`: fecha local AAAA-MM-DD; `hot_lead`: id del lead. */
    subjectKey: text('subject_key').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    /** Resultado sin el texto ni los destinos completos (conteos por estado, señales). */
    details: jsonb('details').notNull().default({}),
  },
  (t) => [
    uniqueIndex('team_report_sends_subject_key').on(t.tenantId, t.kind, t.subjectKey),
    check('team_report_sends_kind_check', inList('kind', TEAM_REPORT_SEND_KINDS)),
  ],
)

export const assistantPropertySearches = pgTable(
  'assistant_property_searches',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    operationType: text('operation_type'),
    propertyType: text('property_type'),
    city: text('city'),
    zone: text('zone'),
    bedroomsMin: integer('bedrooms_min'),
    priceMin: numeric('price_min', { precision: 15, scale: 2 }),
    priceMax: numeric('price_max', { precision: 15, scale: 2 }),
    resultTotal: integer('result_total').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_assistant_property_searches_tenant_created').on(t.tenantId, t.createdAt.desc()),
    check(
      'assistant_property_searches_operation_check',
      sql`operation_type IS NULL OR operation_type IN ('sale', 'rent')`,
    ),
    check(
      'assistant_property_searches_type_check',
      sql`property_type IS NULL OR ${inList('property_type', PROPERTY_TYPES)}`,
    ),
    check(
      'assistant_property_searches_text_check',
      sql`char_length(coalesce(city, '')) <= 120 AND char_length(coalesce(zone, '')) <= 120`,
    ),
    check('assistant_property_searches_total_check', sql`result_total >= 0`),
  ],
)

export const leadSignals = pgTable(
  'lead_signals',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    signal: text('signal').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_lead_signals_lead_created').on(t.tenantId, t.leadId, t.createdAt.desc()),
    check('lead_signals_signal_check', inList('signal', LEAD_INTEREST_SIGNALS)),
  ],
)
