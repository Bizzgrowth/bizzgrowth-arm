import {
  COPILOT_VOICE_CALL_STATUSES,
  COPILOT_VOICE_DEFAULTS,
  COPILOT_VOICE_REJECT_REASONS,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, inList, timestamps } from './common'
import { copilotMembers } from './copilot'
import { tenants } from './tenants'

const tz = { withTimezone: true } as const

/*
 * COPILOTO POR LLAMADA DE WHATSAPP (docs/arquitectura/COPILOTO.md §9). La clave de ElevenLabs
 * NO está aquí: es la de Configuración › Integraciones (`integration_settings`, cifrada).
 */

/**
 * Ajustes por inmobiliaria (una fila). Secretos CIFRADOS con la clave de la plataforma (`cipher`,
 * AAD = tenant): `tool_secret_enc` (cabecera que ElevenLabs envía en el webhook de inicio y en cada
 * herramienta; lo genera el servidor) y `post_call_secret_enc` (HMAC del webhook post-llamada; lo
 * genera ElevenLabs y lo pega el admin). Lee y escribe solo el admin (RLS); los webhooks leen como
 * sistema por el `id` de la fila (va en la URL).
 */
export const copilotVoiceSettings = pgTable(
  'copilot_voice_settings',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    agentId: text('agent_id'),
    phoneNumberId: text('phone_number_id'),
    displayNumber: text('display_number'),
    monthlyMinutes: integer('monthly_minutes')
      .notNull()
      .default(COPILOT_VOICE_DEFAULTS.monthlyMinutes),
    maxCallMinutes: smallint('max_call_minutes')
      .notNull()
      .default(COPILOT_VOICE_DEFAULTS.maxCallMinutes),
    warnPercent: smallint('warn_percent').notNull().default(COPILOT_VOICE_DEFAULTS.warnPercent),
    rejectQrCalls: boolean('reject_qr_calls').notNull().default(true),
    toolSecretEnc: text('tool_secret_enc'),
    postCallSecretEnc: text('post_call_secret_enc'),
    lastTestAt: timestamp('last_test_at', tz),
    lastTestOk: boolean('last_test_ok'),
    lastTestMessage: text('last_test_message'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('copilot_voice_settings_tenant_key').on(t.tenantId),
    check('copilot_voice_settings_minutes_check', sql`monthly_minutes BETWEEN 0 AND 100000`),
    check('copilot_voice_settings_call_check', sql`max_call_minutes BETWEEN 1 AND 60`),
    check('copilot_voice_settings_warn_check', sql`warn_percent BETWEEN 50 AND 95`),
  ],
)

/**
 * PIN personal de cada persona del copiloto (HMAC-SHA-256 con clave derivada del secreto del
 * servidor + inmobiliaria + persona; nunca en claro). 3 fallos seguidos → bloqueo de 15 min.
 */
export const copilotVoicePins = pgTable(
  'copilot_voice_pins',
  {
    memberId: uuid('member_id')
      .primaryKey()
      .references(() => copilotMembers.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pinHash: text('pin_hash').notNull(),
    failedAttempts: smallint('failed_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', tz),
    ...timestamps(),
  },
  (t) => [
    check('copilot_voice_pins_hash_check', sql`pin_hash ~ '^[0-9a-f]{64}$'`),
    index('idx_copilot_voice_pins_tenant').on(t.tenantId),
  ],
)

/**
 * Cada llamada (sesión = conversación de ElevenLabs). Registro de AUDITORÍA: se crea con el primer
 * contacto (webhook de inicio o primera herramienta) y se cierra con el webhook post-llamada
 * (duración, transcripción con el PIN tachado). `caller` = número enmascarado (nunca el completo).
 */
export const copilotVoiceCalls = pgTable(
  'copilot_voice_calls',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id').notNull(),
    memberId: uuid('member_id').references(() => copilotMembers.id, { onDelete: 'set null' }),
    caller: text('caller'),
    status: text('status').notNull().default('pin_pending'),
    reason: text('reason'),
    pinAttempts: smallint('pin_attempts').notNull().default(0),
    pinVerifiedAt: timestamp('pin_verified_at', tz),
    requests: integer('requests').notNull().default(0),
    startedAt: timestamp('started_at', tz).notNull(),
    endedAt: timestamp('ended_at', tz),
    durationSecs: integer('duration_secs'),
    transcript: jsonb('transcript'),
    summarySentAt: timestamp('summary_sent_at', tz),
    warnedAt: timestamp('warned_at', tz),
    ...timestamps(),
  },
  (t) => [
    check('copilot_voice_calls_status_check', inList('status', COPILOT_VOICE_CALL_STATUSES)),
    check(
      'copilot_voice_calls_reason_check',
      sql`reason IS NULL OR ${inList('reason', COPILOT_VOICE_REJECT_REASONS)}`,
    ),
    uniqueIndex('copilot_voice_calls_conversation_key').on(t.tenantId, t.conversationId),
    index('idx_copilot_voice_calls_month').on(t.tenantId, t.startedAt),
    index('idx_copilot_voice_calls_member').on(t.tenantId, t.memberId, t.startedAt),
  ],
)
