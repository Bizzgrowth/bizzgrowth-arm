import { AI_USAGE_OUTCOMES, AI_USAGE_SOURCES } from '@inmobiliaria/contracts'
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
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { emptyTextArray, id, inList } from './common'
import { conversations, leads } from './leads'
import { tenants } from './tenants'

/*
 * CONSUMO DE LA IA (docs/arquitectura/ASISTENTE-CONFIGURABLE.md §12).
 * `ai_usage_turns`: una fila por turno del asistente (o del chat de prueba) con los tokens, las
 * rondas, las herramientas, la duración, si venció el plazo y la versión del asistente usada.
 * Retención 90 días (`AI_USAGE_RETENTION_DAYS`, job de mantenimiento).
 * `ai_usage_monthly`: totales por inmobiliaria, mes (zona horaria del tenant), origen y modelo;
 * se suma en la MISMA transacción que la fila del turno (no se pierde al purgar los turnos).
 * Sin columnas de dinero: el costo se calcula al leer. RLS: solo el admin del tenant lee; escribe
 * el sistema (`app_admin`), nunca `app_user` (migración 0294).
 */
export const aiUsageTurns = pgTable(
  'ai_usage_turns',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    source: text('source').notNull(),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    /** Versión del asistente (nula = valores por defecto o borrador en el chat de prueba). */
    configVersionId: uuid('config_version_id'),
    configVersionNumber: integer('config_version_number'),
    /** `published` · `default` · `draft` · `version` (lo que se le envió a la IA). */
    configMode: text('config_mode'),
    model: text('model').notNull().default(''),
    /** proveedor que terminó el turno (`''` = respuesta de una IA anterior ). */
    provider: text('provider').notNull().default(''),
    /**
     * intentos de la cadena de respaldo `[{provider, model, ok, error, rounds, tokens_*}]`
     * (solo cifras y el tipo de error; nunca claves ni textos). `[]` = un solo modelo.
     */
    attempts: jsonb('attempts').notNull().default(sql`'[]'::jsonb`),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    tokensThought: integer('tokens_thought').notNull().default(0),
    tokensCached: integer('tokens_cached').notNull().default(0),
    rounds: smallint('rounds').notNull().default(0),
    toolCalls: smallint('tool_calls').notNull().default(0),
    /** Nombres de las herramientas usadas (sin argumentos: nunca datos del cliente). */
    tools: text('tools').array().notNull().default(emptyTextArray),
    durationMs: integer('duration_ms').notNull().default(0),
    deadlineHit: boolean('deadline_hit').notNull().default(false),
    outcome: text('outcome').notNull(),
  },
  (t) => [
    check('ai_usage_turns_source_check', inList('source', AI_USAGE_SOURCES)),
    check('ai_usage_turns_outcome_check', inList('outcome', AI_USAGE_OUTCOMES)),
    check(
      'ai_usage_turns_tokens_check',
      sql`tokens_in >= 0 AND tokens_out >= 0 AND tokens_thought >= 0 AND tokens_cached >= 0`,
    ),
    index('idx_ai_usage_turns_tenant').on(t.tenantId, t.occurredAt.desc()),
    index('idx_ai_usage_turns_version').on(t.tenantId, t.configVersionId, t.occurredAt.desc()),
    index('idx_ai_usage_turns_occurred').on(t.occurredAt),
  ],
)

export const aiUsageMonthly = pgTable(
  'ai_usage_monthly',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Primer día del mes en la zona horaria del tenant. */
    period: date('period').notNull(),
    source: text('source').notNull(),
    model: text('model').notNull().default(''),
    turns: integer('turns').notNull().default(0),
    tokensIn: bigint('tokens_in', { mode: 'number' }).notNull().default(0),
    tokensOut: bigint('tokens_out', { mode: 'number' }).notNull().default(0),
    tokensThought: bigint('tokens_thought', { mode: 'number' }).notNull().default(0),
    tokensCached: bigint('tokens_cached', { mode: 'number' }).notNull().default(0),
    toolCalls: integer('tool_calls').notNull().default(0),
    fallbacks: integer('fallbacks').notNull().default(0),
    timeouts: integer('timeouts').notNull().default(0),
    deadlineHits: integer('deadline_hits').notNull().default(0),
    durationMs: bigint('duration_ms', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.period, t.source, t.model] }),
    check('ai_usage_monthly_source_check', inList('source', AI_USAGE_SOURCES)),
    check('ai_usage_monthly_period_check', sql`extract(day from period) = 1`),
  ],
)

/**
 * totales por inmobiliaria, DÍA (zona horaria del tenant), origen, proveedor y modelo.
 * Se suma en la MISMA transacción que la fila del turno (sobrevive a la purga de 90 días de
 * `ai_usage_turns`): el gasto de cualquier rango (día, semana, mes, año o fechas libres) sale de
 * aquí multiplicando por `ai_model_prices` al leer (sin dinero guardado). Cada INTENTO de la
 * cadena suma sus tokens a su propio proveedor/modelo; el turno cuenta en el que lo terminó.
 * RLS como `ai_usage_monthly` (lee el admin del tenant; escribe el sistema); la consola de
 * plataforma lo lee como `app_admin` (migración 0331).
 */
export const aiUsageDaily = pgTable(
  'ai_usage_daily',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    source: text('source').notNull(),
    provider: text('provider').notNull().default(''),
    model: text('model').notNull().default(''),
    /** Turnos que terminó este modelo. */
    turns: integer('turns').notNull().default(0),
    /** De esos, los que respondió como RESPALDO (falló un eslabón anterior). */
    backupTurns: integer('backup_turns').notNull().default(0),
    /** Turnos que acabaron en el mensaje de contingencia (ningún modelo respondió). */
    failedTurns: integer('failed_turns').notNull().default(0),
    tokensIn: bigint('tokens_in', { mode: 'number' }).notNull().default(0),
    tokensOut: bigint('tokens_out', { mode: 'number' }).notNull().default(0),
    tokensThought: bigint('tokens_thought', { mode: 'number' }).notNull().default(0),
    tokensCached: bigint('tokens_cached', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.day, t.source, t.provider, t.model] }),
    check('ai_usage_daily_source_check', inList('source', AI_USAGE_SOURCES)),
    check(
      'ai_usage_daily_counts_check',
      sql`turns >= 0 AND backup_turns >= 0 AND failed_turns >= 0 AND tokens_in >= 0 AND tokens_out >= 0 AND tokens_thought >= 0 AND tokens_cached >= 0`,
    ),
    index('idx_ai_usage_daily_day').on(t.day),
  ],
)
