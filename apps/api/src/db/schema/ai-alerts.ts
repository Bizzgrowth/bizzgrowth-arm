import { AI_ALERT_TARGET_KINDS, AI_FAILURE_KINDS, INFRA_LEVELS } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { id, inList, timestamps } from './common'
import { tenants } from './tenants'

const tz = { withTimezone: true } as const

/*
 * AVISOS CUANDO LA IA FALLA (docs/arquitectura/IA-PROVEEDORES.md §6). Si la IA no
 * puede responder, al cliente no se le envía nada y el equipo recibe una nota corta,
 * deduplicada por inmobiliaria y tipo de falla. Todo se gestiona desde el panel (nada en código).
 */

/**
 * Destinos del aviso: correo, celular de WhatsApp o grupo de WhatsApp. `tenant_id` NULL = de la
 * PLATAFORMA (los gestiona el superadministrador); con tenant = de esa inmobiliaria (su admin,
 * Configuración › Notificaciones). Se pueden agregar, editar, borrar, apagar y probar. Se leen
 * en cada aviso (sin caché): un cambio aplica en el siguiente.
 */
export const aiAlertTargets = pgTable(
  'ai_alert_targets',
  {
    id: id(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** Correo, celular E.164 o id del grupo (`…@g.us`). */
    value: text('value').notNull(),
    /** Nombre para reconocerlo («Gerencia», «Grupo de asesores»). */
    label: text('label'),
    enabled: boolean('enabled').notNull().default(true),
    /**
     * qué avisos recibe (`AI_ALERT_TOPICS`). Los que ya existían quedan solo con
     * `ai_failures` (no cambia lo que recibían); los nuevos eligen en el panel.
     */
    topics: text('topics').array().notNull().default(sql`ARRAY['ai_failures']::text[]`),
    createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    check('ai_alert_targets_kind_check', inList('kind', AI_ALERT_TARGET_KINDS)),
    check('ai_alert_targets_value_check', sql`length(value) BETWEEN 3 AND 254`),
    check('ai_alert_targets_label_check', sql`label IS NULL OR length(label) <= 80`),
    check(
      'ai_alert_targets_topics_check',
      sql`cardinality(topics) BETWEEN 1 AND 5 AND topics <@ ARRAY['appointments','attention','ai_failures','infra','copilot']::text[]`,
    ),
    index('idx_ai_alert_targets_tenant').on(t.tenantId),
  ],
)

/** Ajustes de la PLATAFORMA (una fila, id = 1): minutos entre avisos del mismo tipo. */
export const platformAiAlerts = pgTable(
  'platform_ai_alerts',
  {
    id: smallint('id').primaryKey().default(1),
    windowMinutes: smallint('window_minutes').notNull().default(15),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  () => [
    check('platform_ai_alerts_singleton_check', sql`id = 1`),
    check('platform_ai_alerts_window_check', sql`window_minutes BETWEEN 5 AND 240`),
  ],
)

/**
 * Una falla en curso por inmobiliaria y tipo (`rate_limit`, `auth`, `providers_down`,
 * `deadline`, `not_configured`, `unavailable`). `pending` = mensajes sin responder desde el
 * último aviso; el job de cada minuto avisa lo acumulado al cumplirse la ventana. Al volver a
 * responder la IA se avisa «volvió a funcionar» y la fila se borra. Solo cifras y el motivo
 * (texto propio, sin datos del cliente ni claves). Escribe el sistema (migración 0334).
 */
export const aiFailureIncidents = pgTable(
  'ai_failure_incidents',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    reason: text('reason').notNull(),
    openedAt: timestamp('opened_at', tz).notNull().defaultNow(),
    /** Inicio de lo que aún no se avisó. */
    windowStart: timestamp('window_start', tz).notNull().defaultNow(),
    lastFailureAt: timestamp('last_failure_at', tz).notNull().defaultNow(),
    pending: integer('pending').notNull().default(0),
    total: integer('total').notNull().default(0),
    lastAlertAt: timestamp('last_alert_at', tz),
    updatedAt: timestamp('updated_at', tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.kind] }),
    check('ai_failure_incidents_kind_check', inList('kind', AI_FAILURE_KINDS)),
    check('ai_failure_incidents_counts_check', sql`pending >= 0 AND total >= 0`),
  ],
)

/**
 * AVISOS DEL SERVIDOR (docs/seguridad/ALERTAS-SERVIDOR.md). Ajustes de la PLATAFORMA (una
 * fila, id = 1): umbrales editables en la consola, si los avisos están encendidos, qué línea de
 * WhatsApp los envía y el último reporte de `scripts/vigilar.sh` (la API avisa si deja de llegar).
 */
export const platformInfraAlerts = pgTable(
  'platform_infra_alerts',
  {
    id: smallint('id').primaryKey().default(1),
    enabled: boolean('enabled').notNull().default(true),
    /** Inmobiliaria cuya línea conectada envía el WhatsApp (NULL = la primera que tenga línea). */
    viaTenantId: uuid('via_tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    diskPercent: smallint('disk_percent').notNull().default(85),
    memoryPercent: smallint('memory_percent').notNull().default(90),
    certDays: smallint('cert_days').notNull().default(14),
    backupHours: smallint('backup_hours').notNull().default(26),
    repeatMinutes: smallint('repeat_minutes').notNull().default(360),
    lastReportAt: timestamp('last_report_at', tz),
    lastReportHost: text('last_report_host'),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  () => [
    check('platform_infra_alerts_singleton_check', sql`id = 1`),
    check('platform_infra_alerts_disk_check', sql`disk_percent BETWEEN 50 AND 99`),
    check('platform_infra_alerts_memory_check', sql`memory_percent BETWEEN 50 AND 99`),
    check('platform_infra_alerts_cert_check', sql`cert_days BETWEEN 1 AND 60`),
    check('platform_infra_alerts_backup_check', sql`backup_hours BETWEEN 2 AND 240`),
    check('platform_infra_alerts_repeat_check', sql`repeat_minutes BETWEEN 15 AND 1440`),
  ],
)

/**
 * Avisos del servidor ABIERTOS (uno por chequeo que está fallando: `servicio:api`, `disco`…). La
 * fila nace al fallar y se borra al recuperarse (con aviso de recuperación si se había avisado).
 * `last_notified_at` NULL = todavía no salió ningún aviso (p. ej. no había destinos). Solo cifras
 * y textos propios del servidor, sin datos de clientes. Escribe el sistema.
 */
export const infraAlertState = pgTable(
  'infra_alert_state',
  {
    key: text('key').primaryKey(),
    level: text('level').notNull(),
    summary: text('summary').notNull(),
    openedAt: timestamp('opened_at', tz).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', tz).notNull().defaultNow(),
    lastNotifiedAt: timestamp('last_notified_at', tz),
    notifyCount: integer('notify_count').notNull().default(0),
  },
  () => [
    check('infra_alert_state_level_check', inList('level', INFRA_LEVELS)),
    check('infra_alert_state_key_check', sql`length(key) BETWEEN 1 AND 80`),
    check('infra_alert_state_count_check', sql`notify_count >= 0`),
  ],
)
