import {
  AUDIT_ACTOR_TYPES,
  AUTOMATION_TYPES,
  EXCLUDED_CONTACT_SOURCES,
  INTEGRATION_KINDS,
  SUBSCRIPTION_STATUSES,
  TENANT_PLANS,
  TENANT_STATUSES,
  USER_ROLES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  index,
  inet,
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
import { user } from './auth'
import { createdAt, id, inList, timestamps } from './common'

/**
 * Inmobiliaria cliente. v2 elimina las columnas `whatsapp_*`, `meta_*` y `n8n_workflow_id`
 * (ahora en `whatsapp_channels`) y agrega `public_settings`: lo único de configuración que
 * expone el catálogo público (vista `public_catalog_tenants`).
 */
export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique('tenants_slug_key'),
    logoUrl: text('logo_url'),
    /** Imagen original del logo (antes de recortar) y encuadre aplicado: permiten reajustarlo. */
    logoSourceUrl: text('logo_source_url'),
    logoCrop: jsonb('logo_crop'),
    /** Configuración privada del tenant (solo miembros del tenant). */
    settings: jsonb('settings').notNull().default({}),
    /** Configuración visible en el catálogo público (p. ej. `whatsapp_contact`, colores). */
    publicSettings: jsonb('public_settings').notNull().default({}),
    plan: text('plan').notNull().default('esencial'),
    botPrompt: text('bot_prompt'),
    /**
     * Estado operativo que fija la PLATAFORMA: `suspended` = su panel muestra un aviso y
     * sus propiedades no salen en el portal (la política de `app_public` sobre `tenants` solo
     * ve las activas, migración 0071).
     */
    status: text('status').notNull().default('active'),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    /** Motivo interno de la suspensión (solo plataforma y auditoría). */
    suspendedReason: text('suspended_reason'),
    /**
     * Decisión de la PLATAFORMA: sus inmuebles se publican en el portal y en `/p/:slug`
     * (además del interruptor propio `public_settings.catalog_enabled`). La inmobiliaria NO
     * puede cambiarla (app_user no tiene UPDATE sobre esta columna).
     */
    portalEnabled: boolean('portal_enabled').notNull().default(true),
    /**
     * interruptor GENERAL del copiloto del equipo (Configuración › Notificaciones, solo el
     * admin). Apagado = el copiloto ignora todo, en grupos y chats directos; apagarlo cancela las
     * propuestas pendientes e invalida los códigos de vinculación (modules/copilot/switch.ts).
     */
    copilotEnabled: boolean('copilot_enabled').notNull().default(true),
    /**
     * números de WhatsApp (bandejas) vigentes que puede tener. Lo fija la PLATAFORMA (por
     * defecto 1; en el futuro según el plan). app_user no tiene UPDATE sobre esta columna; el
     * trigger de `whatsapp_numbers` lo hace cumplir además de la API.
     */
    whatsappNumbersLimit: integer('whatsapp_numbers_limit').notNull().default(1),
    ...timestamps(),
  },
  () => [
    check('tenants_whatsapp_numbers_limit_check', sql`whatsapp_numbers_limit BETWEEN 1 AND 50`),
    check('tenants_plan_valid', inList('plan', TENANT_PLANS)),
    check('tenants_status_check', inList('status', TENANT_STATUSES)),
    check('tenants_slug_format', sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
)

/**
 * Perfil de negocio del usuario. `id` = `auth.user.id` (Better Auth); borrar el usuario de
 * auth borra el perfil.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    avatarUrl: text('avatar_url'),
    /** Imagen original del avatar (antes de recortar) y encuadre aplicado: permiten reajustarlo. */
    avatarSourceUrl: text('avatar_source_url'),
    avatarCrop: jsonb('avatar_crop'),
    phone: text('phone'),
    role: text('role').notNull().default('agent'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    check('users_role_check', inList('role', USER_ROLES)),
    uniqueIndex('idx_users_tenant_email').on(t.tenantId, t.email),
  ],
)

/**
 * Contadores por tenant (código de propiedad, ticket de escalación). Se incrementan con
 * `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` (bloqueo de fila): seguro ante
 * concurrencia y sin huecos si la transacción se revierte. Solo lo tocan los triggers.
 */
export const tenantCounters = pgTable(
  'tenant_counters',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    value: integer('value').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.kind], name: 'tenant_counters_pkey' }),
    check('tenant_counters_kind_check', inList('kind', ['property_code', 'escalation_ticket'])),
  ],
)

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    stripeCustomerId: text('stripe_customer_id').notNull(),
    stripeSubscriptionId: text('stripe_subscription_id'),
    stripePriceId: text('stripe_price_id'),
    plan: text('plan').notNull(),
    status: text('status').notNull().default('active'),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    canceledAt: timestamp('canceled_at', { withTimezone: true }),
    trialEnd: timestamp('trial_end', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check('subscriptions_plan_valid', inList('plan', TENANT_PLANS)),
    check('subscriptions_status_check', inList('status', SUBSCRIPTION_STATUSES)),
    uniqueIndex('idx_subscriptions_tenant_id').on(t.tenantId),
    index('idx_subscriptions_stripe_customer').on(t.stripeCustomerId),
    uniqueIndex('idx_subscriptions_stripe_sub')
      .on(t.stripeSubscriptionId)
      .where(sql`stripe_subscription_id IS NOT NULL`),
  ],
)

/** Claves M2M por tenant. Solo se guarda prefijo (8) + SHA-256 hex (64) de la clave. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    scopes: text('scopes').array().notNull().default(sql`ARRAY['read', 'write']::text[]`),
    isActive: boolean('is_active').notNull().default(true),
    rateLimitPerMinute: integer('rate_limit_per_minute').notNull().default(60),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    label: text('label'),
    ...timestamps(),
  },
  (t) => [
    check('api_keys_key_hash_len_chk', sql`char_length(key_hash) = 64`),
    check('api_keys_key_prefix_len_chk', sql`char_length(key_prefix) = 8`),
    uniqueIndex('idx_api_keys_key_hash').on(t.keyHash),
    index('idx_api_keys_tenant_active').on(t.tenantId, t.isActive),
  ],
)

export const tenantAutomations = pgTable(
  'tenant_automations',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    config: jsonb('config').notNull().default({}),
    ...timestamps(),
  },
  (t) => [
    check('tenant_automations_type_check', inList('type', AUTOMATION_TYPES)),
    unique('tenant_automations_tenant_id_type_key').on(t.tenantId, t.type),
    index('idx_tenant_automations_enabled').on(t.type).where(sql`enabled = true`),
  ],
)

export const excludedContacts = pgTable(
  'excluded_contacts',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** E.164. Null cuando solo queda la huella (datos suprimidos o cliente sin teléfono). */
    phone: text('phone'),
    name: text('name'),
    reason: text('reason'),
    /** `manual`, `revocation` (revocó por chat) o `suppression` (datos suprimidos). */
    source: text('source').notNull().default('manual'),
    /**
     * huella HMAC-SHA256 (clave derivada de APP_ENCRYPTION_KEY) de la identidad del contacto
     * en su canal (`whatsapp:+57…`, `instagram:<IGSID>`), para reconocerlo sin guardar el dato.
     */
    contactHash: text('contact_hash'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('excluded_contacts_tenant_id_phone_key').on(t.tenantId, t.phone),
    unique('excluded_contacts_tenant_id_contact_hash_key').on(t.tenantId, t.contactHash),
    check('excluded_contacts_source_check', inList('source', EXCLUDED_CONTACT_SOURCES)),
    check('excluded_contacts_identity_check', sql`phone IS NOT NULL OR contact_hash IS NOT NULL`),
  ],
)

/**
 * Integraciones por tenant (Wasi, Notion, Stripe, correo, IA...). `config` = datos no
 * secretos; `secrets_encrypted` = JSON cifrado con AES-256-GCM por la API
 * (`APP_ENCRYPTION_KEY`). La base nunca ve secretos en claro.
 */
export const integrationSettings = pgTable(
  'integration_settings',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    config: jsonb('config').notNull().default({}),
    secretsEncrypted: text('secrets_encrypted'),
    ...timestamps(),
  },
  (t) => [
    check('integration_settings_kind_check', inList('kind', INTEGRATION_KINDS)),
    unique('integration_settings_tenant_kind_key').on(t.tenantId, t.kind),
  ],
)

/** Bitácora de auditoría (solo inserción). `diff` = cambios relevantes, nunca secretos. */
/**
 * Bitácora de auditoría A PRUEBA DE MANIPULACIÓN (migración 0012): solo inserción para todos
 * los roles de aplicación (sin UPDATE/DELETE/TRUNCATE; un trigger rechaza modificaciones salvo
 * el borrado en cascada de un tenant) y encadenada con hash por tenant: cada fila guarda
 * `prev_hash` y `row_hash = sha256(prev_hash || contenido)`; `verify_audit_chain(tenant)`
 * detecta cualquier fila alterada o borrada. `actor_user_id` sin FK: el rastro sobrevive al
 * borrado del usuario.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id'),
    actorType: text('actor_type').notNull().default('user'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    diff: jsonb('diff'),
    ip: inet('ip'),
    createdAt: createdAt(),
    /** Posición en la cadena del tenant (la asigna el trigger). */
    chainSeq: bigint('chain_seq', { mode: 'number' }),
    /** Hash (hex) de la fila anterior de la cadena y de esta fila (los asigna el trigger). */
    prevHash: text('prev_hash'),
    rowHash: text('row_hash'),
  },
  (t) => [
    check('audit_log_actor_type_check', inList('actor_type', AUDIT_ACTOR_TYPES)),
    // incluye `id` (desempate del listado): el planificador lee en orden con LIMIT.
    index('idx_audit_log_tenant_created').on(
      t.tenantId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    index('idx_audit_log_tenant_chain').on(t.tenantId, t.chainSeq),
  ],
)

/** Cabeza de la cadena de hash de `audit_log` por tenant (`system` = filas sin tenant). */
export const auditChainHeads = pgTable('audit_chain_heads', {
  chainKey: text('chain_key').primaryKey(),
  seq: bigint('seq', { mode: 'number' }).notNull().default(0),
  head: text('head').notNull(),
})

/**
 * Consumo de cuotas por tenant y período (p. ej. peticiones de IA del panel por día). Solo lo
 * escribe la función `consume_tenant_quota` (SECURITY DEFINER, tenant del contexto RLS).
 */
/**
 * Métricas de `tenant_usage`: `ai_requests` (peticiones de IA del panel por día UTC) y
 * `lead_quota_alert` (mayor umbral % del límite mensual de leads ya avisado al admin;
 * `period` = primer día del mes en la zona del tenant, `count` = umbral).
 */
export const TENANT_USAGE_METRICS = ['ai_requests', 'lead_quota_alert'] as const

export const tenantUsage = pgTable(
  'tenant_usage',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    metric: text('metric').notNull(),
    period: date('period', { mode: 'string' }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.metric, t.period], name: 'tenant_usage_pkey' }),
    check('tenant_usage_metric_check', inList('metric', TENANT_USAGE_METRICS)),
  ],
)
