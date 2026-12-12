import {
  CHANNEL_TYPES,
  MESSAGING_PROVIDERS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_RECIPIENT_TYPES,
  NOTIFICATION_RELATED_TYPES,
  NOTIFICATION_STATUSES,
  PENDING_FAILURE_TYPES,
  PENDING_ROLES,
  PENDING_STATUSES,
  WHATSAPP_CHANNEL_STATUSES,
  WHATSAPP_PROVIDERS,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, emptyTextArray, id, inList, timestamps } from './common'
import { leads } from './leads'
import { tenants, users } from './tenants'

/**
 * Número de WhatsApp = BANDEJA (CANALES-Y-BANDEJA.md §2). Identidad = `phone_e164`
 * (NULL mientras una vía QR nueva no se escanea). Sus VÍAS son filas de `whatsapp_channels`
 * (`number_id`, una por proveedor); `active_channel_id` = la vía por la que se envía.
 * Un número vigente pertenece a UNA sola inmobiliaria (único global entre los no archivados);
 * archivado (`archived_at`) = se borró con historial: conserva sus datos, sale del límite
 * (`tenants.whatsapp_numbers_limit`) y vuelve a la vida si se conecta otra vez ese número.
 * `is_default` = número de los avisos al equipo (antes era del canal).
 */
export const whatsappNumbers = pgTable(
  'whatsapp_numbers',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    phoneE164: text('phone_e164'),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    activeChannelId: uuid('active_channel_id').references((): AnyPgColumn => whatsappChannels.id, {
      onDelete: 'set null',
    }),
    /** Hay que preguntar "¿qué vía usar?" (se unió una vía con otra ya conectada). */
    routePromptAt: timestamp('route_prompt_at', { withTimezone: true }),
    /** Modo prueba: el asistente solo responde a `test_contacts` (≤ 10, E.164). */
    testMode: boolean('test_mode').notNull().default(false),
    testContacts: text('test_contacts').array().notNull().default(emptyTextArray),
    /** Calentamiento de una vía Evolution nueva: sin proactivos hasta esta fecha. */
    warmupUntil: timestamp('warmup_until', { withTimezone: true }),
    lastError: text('last_error'),
    switchedAt: timestamp('switched_at', { withTimezone: true }),
    switchedBy: uuid('switched_by').references(() => users.id, { onDelete: 'set null' }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check(
      'whatsapp_numbers_phone_check',
      sql`phone_e164 IS NULL OR phone_e164 ~ '^\\+[1-9][0-9]{6,14}$'`,
    ),
    check('whatsapp_numbers_test_contacts_check', sql`cardinality(test_contacts) <= 10`),
    check('whatsapp_numbers_archived_default_check', sql`archived_at IS NULL OR NOT is_default`),
    // Un número vigente = una inmobiliaria (D5). Archivado: no bloquea a otra inmobiliaria.
    uniqueIndex('whatsapp_numbers_phone_live_key')
      .on(t.phoneE164)
      .where(sql`phone_e164 IS NOT NULL AND archived_at IS NULL`),
    // Dentro de la inmobiliaria: una bandeja por número (incluidas las archivadas).
    uniqueIndex('whatsapp_numbers_tenant_phone_key')
      .on(t.tenantId, t.phoneE164)
      .where(sql`phone_e164 IS NOT NULL`),
    uniqueIndex('whatsapp_numbers_one_default_per_tenant').on(t.tenantId).where(sql`is_default`),
    index('idx_whatsapp_numbers_tenant').on(t.tenantId, t.createdAt),
  ],
)

/**
 * Canales de mensajería por tenant: WhatsApp (Evolution, Meta Cloud API, Twilio), Instagram
 * Direct y Facebook Messenger (`channel_type`). El nombre de la tabla es histórico (nació solo
 * para WhatsApp). Reemplaza las columnas `tenants.whatsapp_*`/`meta_*` de v1.
 * `credentials_encrypted` = JSON de credenciales cifrado por la API con AES-256-GCM
 * (`APP_ENCRYPTION_KEY`); `webhook_secret_hash` = SHA-256 del secreto/verify token del webhook.
 * `external_id` = nombre de instancia (Evolution), phone_number_id (Meta), sender SID (Twilio),
 * id de la cuenta profesional de Instagram o id de la página de Facebook (Messenger): con
 * `provider` resuelve el canal de un webhook. `account_handle` = `@usuario` / nombre de página.
 */
export const whatsappChannels = pgTable(
  'whatsapp_channels',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    channelType: text('channel_type').notNull().default('whatsapp'),
    provider: text('provider').notNull(),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    status: text('status').notNull().default('disconnected'),
    phoneNumber: text('phone_number'),
    accountHandle: text('account_handle'),
    /** QR temporal (base64) mientras se vincula Evolution; se limpia al conectar. */
    qrCode: text('qr_code'),
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    credentialsEncrypted: text('credentials_encrypted'),
    webhookSecretHash: text('webhook_secret_hash'),
    externalId: text('external_id'),
    lastError: text('last_error'),
    /**
     * Instagram (inicio de sesión de Instagram): el token de larga duración vence a los 60 días.
     * El job `instagram-token-refresh` lo renueva antes (`refresh_access_token`) y guarda aquí
     * el vencimiento que informa Meta; si falla, `token_refresh_error` + aviso a los admins
     * (`token_alerted_at`: como máximo uno por día).
     */
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    tokenRefreshedAt: timestamp('token_refreshed_at', { withTimezone: true }),
    tokenRefreshError: text('token_refresh_error'),
    tokenAlertedAt: timestamp('token_alerted_at', { withTimezone: true }),
    /**
     * CAÍDA de la vía (estaba conectada y pasó a desconectada o con error sin que nadie la
     * desconectara desde el panel). La vigilancia (`whatsapp/channels/down-watch.ts`) avisa UNA
     * vez por caída (`down_alerted_at`) y, al volver a conectarse, avisa la reconexión.
     */
    downSince: timestamp('down_since', { withTimezone: true }),
    downAlertedAt: timestamp('down_alerted_at', { withTimezone: true }),
    /**
     * número (bandeja) de esta VÍA de WhatsApp; obligatorio en WhatsApp y nulo en
     * Instagram/Messenger. Borrar el número borra sus vías (los mensajes quedan: `SET NULL`).
     */
    numberId: uuid('number_id').references((): AnyPgColumn => whatsappNumbers.id, {
      onDelete: 'cascade',
    }),
    /** estado de aprobación de las plantillas de Meta (no secreto). */
    templatesState: jsonb('templates_state'),
    /** calidad del número que informa Meta (`GREEN|YELLOW|RED`). */
    qualityRating: text('quality_rating'),
    /**
     * LID propio de la línea (solo dígitos). En los grupos WhatsApp menciona por LID: con él
     * el copiloto sabe que lo mencionaron. Lo aprende de sus propios mensajes y de las respuestas.
     */
    selfLid: text('self_lid'),
    ...timestamps(),
  },
  (t) => [
    check('whatsapp_channels_provider_check', inList('provider', MESSAGING_PROVIDERS)),
    check('whatsapp_channels_channel_type_check', inList('channel_type', CHANNEL_TYPES)),
    check(
      'whatsapp_channels_type_provider_check',
      sql`(channel_type = 'whatsapp' AND ${inList('provider', WHATSAPP_PROVIDERS)}) OR (channel_type <> 'whatsapp' AND provider = channel_type)`,
    ),
    check('whatsapp_channels_status_check', inList('status', WHATSAPP_CHANNEL_STATUSES)),
    check('whatsapp_channels_self_lid_check', sql`self_lid IS NULL OR self_lid ~ '^[0-9]{5,25}$'`),
    // (se crean al final del relleno 0302): toda vía de WhatsApp es de un número y el
    // predeterminado de WhatsApp es el NÚMERO.
    check(
      'whatsapp_channels_number_check',
      sql`(channel_type = 'whatsapp') = (number_id IS NOT NULL)`,
    ),
    check(
      'whatsapp_channels_whatsapp_default_check',
      sql`channel_type <> 'whatsapp' OR NOT is_default`,
    ),
    unique('whatsapp_channels_provider_external_key').on(t.provider, t.externalId),
    // como máximo una vía por proveedor en cada número.
    unique('whatsapp_channels_number_provider_key').on(t.numberId, t.provider),
    // Un predeterminado por tenant y tipo de canal (Instagram/Messenger; WhatsApp: el número).
    uniqueIndex('whatsapp_channels_one_default_per_tenant_type')
      .on(t.tenantId, t.channelType)
      .where(sql`is_default`),
    index('idx_whatsapp_channels_tenant').on(t.tenantId),
  ],
)

/**
 * Deduplicación de mensajes entrantes de webhooks (reintentos del proveedor). Limpieza por
 * TTL con `received_at` (job de sistema). Solo la usa el rol de sistema.
 */
export const inboundDedup = pgTable(
  'inbound_dedup',
  {
    provider: text('provider').notNull(),
    messageId: text('message_id').notNull(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * clave del contacto (`replyKey`: tenant + remitente) de un mensaje del cliente, y cuándo
     * terminó su trabajo de entrada. Sin `done_at` = aún se procesa (descarga, transcripción,
     * descripción): el turno de respuesta lo espera, con el tope de la ventana.
     */
    senderKey: text('sender_key'),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.messageId], name: 'inbound_dedup_pkey' }),
    index('idx_inbound_dedup_received_at').on(t.receivedAt),
    index('idx_inbound_dedup_in_flight')
      .on(t.senderKey, t.receivedAt)
      .where(sql`sender_key IS NOT NULL AND done_at IS NULL`),
  ],
)

/** Cola de reintentos de mensajes (registro en BD y/o envío por WhatsApp fallidos). */
export const pendingMessages = pgTable(
  'pending_messages',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    channelId: uuid('channel_id').references(() => whatsappChannels.id, { onDelete: 'set null' }),
    phone: text('phone').notNull(),
    phoneRaw: text('phone_raw').notNull(),
    /** Identificador externo del canal (instancia Evolution en v1). */
    instance: text('instance').notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    whatsappMessageId: text('whatsapp_message_id'),
    failureType: text('failure_type').notNull(),
    retryCount: integer('retry_count').notNull().default(0),
    maxRetries: integer('max_retries').notNull().default(5),
    lastError: text('last_error'),
    status: text('status').notNull().default('pending'),
    createdAt: createdAt(),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    check('pending_messages_failure_type_check', inList('failure_type', PENDING_FAILURE_TYPES)),
    check('pending_messages_role_check', inList('role', PENDING_ROLES)),
    check('pending_messages_status_check', inList('status', PENDING_STATUSES)),
    index('idx_pending_messages_due')
      .on(t.nextRetryAt)
      .where(sql`status IN ('pending', 'retrying')`),
    index('idx_pending_messages_tenant').on(t.tenantId),
  ],
)

export const notificationLogs = pgTable(
  'notification_logs',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    templateName: text('template_name'),
    recipientPhone: text('recipient_phone'),
    recipientName: text('recipient_name'),
    recipientType: text('recipient_type'),
    relatedType: text('related_type'),
    relatedId: uuid('related_id'),
    status: text('status').notNull().default('pending'),
    errorMessage: text('error_message'),
    /** Id del mensaje en el proveedor (nombre heredado de v1). */
    metaMessageId: text('meta_message_id'),
    createdAt: createdAt(),
  },
  (t) => [
    check('notification_logs_channel_check', inList('channel', NOTIFICATION_CHANNELS)),
    check(
      'notification_logs_recipient_type_check',
      sql`recipient_type IS NULL OR ${inList('recipient_type', NOTIFICATION_RECIPIENT_TYPES)}`,
    ),
    check(
      'notification_logs_related_type_check',
      sql`related_type IS NULL OR ${inList('related_type', NOTIFICATION_RELATED_TYPES)}`,
    ),
    check('notification_logs_status_check', inList('status', NOTIFICATION_STATUSES)),
    index('idx_notification_logs_related').on(t.relatedType, t.relatedId),
    index('idx_notification_logs_tenant_created').on(t.tenantId, t.createdAt.desc()),
  ],
)

/** Números marcados como spam (global, sin tenant). Solo rol de sistema. */
export const spamNumbers = pgTable(
  'spam_numbers',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    createdAt: createdAt(),
    number: bigint('number', { mode: 'number' }),
    isBlocked: boolean('is_blocked').notNull().default(true),
  },
  (t) => [unique('spam_numbers_number_key').on(t.number)],
)
