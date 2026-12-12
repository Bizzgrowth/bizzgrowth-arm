import { date, index, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, timestamps } from './common'
import { leads } from './leads'
import { tenants } from './tenants'

/**
 * ajustes de la voz del Empleado IA por inmobiliaria (una fila): `config` = ajustes de uso
 * (voces elegidas, modo, cuándo hablar; esquema `assistantVoiceConfigSchema`). La clave de
 * ElevenLabs NO está aquí: vive cifrada en `integration_settings` (`kind = 'elevenlabs'`).
 * `last_failure_alert_on` = día (zona de la inmobiliaria) del último aviso de «sin saldo / falla»
 * al equipo: un aviso por día.
 */
export const assistantVoice = pgTable(
  'assistant_voice',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    config: jsonb('config').notNull().default({}),
    lastFailureAlertOn: date('last_failure_alert_on'),
    ...timestamps(),
  },
  (t) => [unique('assistant_voice_tenant_key').on(t.tenantId)],
)

/**
 * la voz FIJA de cada cliente (modo «una voz por chat»). Se asigna al azar la primera vez
 * que se le habla con voz y se conserva en todas sus conversaciones; si esa voz sale del grupo se
 * reasigna una nueva (que también queda fija).
 */
export const leadVoices = pgTable(
  'lead_voices',
  {
    leadId: uuid('lead_id')
      .primaryKey()
      .references(() => leads.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    voiceId: text('voice_id').notNull(),
    voiceName: text('voice_name').notNull(),
    assignedAt: createdAt(),
  },
  (t) => [index('idx_lead_voices_tenant').on(t.tenantId)],
)
