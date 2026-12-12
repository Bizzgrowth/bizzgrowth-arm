import {
  CHANNEL_TYPES,
  CONVERSATION_STATUSES,
  LEAD_NAME_SOURCES,
  LEAD_SOURCES,
  LEAD_STATUS_CHANGE_SOURCES,
  LEAD_STATUSES,
  LEAD_VERIFICATION_SIGNALS,
  MESSAGE_KINDS,
  MESSAGE_ROLES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, emptyTextArray, id, inList, timestamps } from './common'
import { leadSpamColumns } from './lead-spam'
import { properties } from './properties'
import { tenants, users } from './tenants'
import { whatsappChannels } from './whatsapp'
import { whatsappGroups } from './whatsapp-groups'

/** Estados de entrega de un mensaje saliente (`messages.delivery_status`). */
export const MESSAGE_DELIVERY_STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed'] as const
export type MessageDeliveryStatus = (typeof MESSAGE_DELIVERY_STATUSES)[number]

export const leads = pgTable(
  'leads',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /**
     * Teléfono E.164. WhatsApp: identidad del lead, NULL si WhatsApp ocultó el número (el
     * lead se reconoce por `whatsapp_lid`/`whatsapp_bsuid` hasta conocerlo). Instagram/Messenger:
     * opcional (lo da el cliente).
     */
    phone: text('phone'),
    /** LID de WhatsApp (Evolution `…@lid`, solo los dígitos). Identidad estable, no llamable. */
    whatsappLid: text('whatsapp_lid'),
    /** BSUID de la Cloud API de Meta (`CO.123…`), por portafolio de negocio. */
    whatsappBsuid: text('whatsapp_bsuid'),
    /** Canal de atención (`whatsapp|instagram|messenger`). */
    channel: text('channel').notNull().default('whatsapp'),
    /** Id del remitente en el canal: IGSID (Instagram) o PSID (Messenger); null en WhatsApp. */
    channelUserId: text('channel_user_id'),
    /** `@usuario` de Instagram o el nombre de usuario de WhatsApp (si Meta lo entrega). */
    channelHandle: text('channel_handle'),
    /** Canal (cuenta de Instagram / página) por el que se le responde: los IGSID/PSID son por cuenta. */
    contactChannelId: uuid('contact_channel_id').references(() => whatsappChannels.id, {
      onDelete: 'set null',
    }),
    /** Nombre que dio el cliente o escribió el equipo (nunca el del perfil). */
    name: text('name'),
    /** origen de `name` (`client|agent|import`; `LEAD_NAME_SOURCES`). */
    nameSource: text('name_source'),
    /**
     * nombre del perfil (pushName de WhatsApp, nombre/usuario de Instagram o Messenger).
     * Solo lo ve el equipo («Nombre en WhatsApp»); el asistente no lo usa (puede ser un apodo o
     * algo ofensivo).
     */
    profileName: text('profile_name'),
    email: text('email'),
    status: text('status').notNull().default('new'),
    score: integer('score').notNull().default(0),
    preferences: jsonb('preferences').notNull().default({}),
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    source: text('source').notNull().default('whatsapp'),
    tags: text('tags').array().notNull().default(emptyTextArray),
    notes: text('notes'),
    lastContactAt: timestamp('last_contact_at', { withTimezone: true }).defaultNow(),
    conversationSummary: text('conversation_summary'),
    propertiesViewed: jsonb('properties_viewed').notNull().default([]),
    /** Creado por el bot con el límite mensual del plan ya superado (no se bloquea). */
    overPlan: boolean('over_plan').notNull().default(false),
    /**
     * cuándo y por qué señal quedó verificado. Nulos = "Me interesa" del portal sin señal
     * real todavía (no cuenta en las métricas). El resto de altas nacen verificadas (`origin`).
     */
    verifiedAt: timestamp('verified_at', { withTimezone: true }).defaultNow(),
    verifiedVia: text('verified_via').default('origin'),
    /** Asesor que lo validó a mano (`verified_via = 'advisor'`). */
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    /**
     * desde cuándo ES lead. NULL = CONTACTO (el equipo escribió primero —Bandeja o celular
     * de la línea— y aún no responde): tiene chat pero no cuenta como lead en ninguna parte
     * (`isLead`). Pasa a lead con su primer mensaje (`leads/contact.ts`); las demás altas, `now()`.
     */
    leadSince: timestamp('lead_since', { withTimezone: true }).defaultNow(),
    /** último cambio de estado (trigger de 0381): cuándo, por qué vía y quién. */
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
    statusChangedSource: text('status_changed_source'),
    statusChangedUserId: uuid('status_changed_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...leadSpamColumns,
    ...timestamps(),
  },
  (t) => [
    index('idx_leads_over_plan').on(t.tenantId, t.createdAt).where(sql`over_plan`),
    index('idx_leads_unverified').on(t.tenantId, t.createdAt).where(sql`verified_at IS NULL`),
    check(
      'leads_verified_via_check',
      sql`verified_via IS NULL OR ${inList('verified_via', LEAD_VERIFICATION_SIGNALS)}`,
    ),
    check('leads_verified_pair_check', sql`(verified_at IS NULL) = (verified_via IS NULL)`),
    check('leads_score_check', sql`score >= 0 AND score <= 100`),
    check('leads_source_check', inList('source', LEAD_SOURCES)),
    check('leads_status_check', inList('status', LEAD_STATUSES)),
    check('leads_channel_check', inList('channel', CHANNEL_TYPES)),
    check(
      'leads_channel_identity_check',
      sql`(channel = 'whatsapp' AND (phone IS NOT NULL OR whatsapp_lid IS NOT NULL OR whatsapp_bsuid IS NOT NULL)) OR (channel <> 'whatsapp' AND channel_user_id IS NOT NULL)`,
    ),
    check(
      'leads_name_source_check',
      sql`name_source IS NULL OR ${inList('name_source', LEAD_NAME_SOURCES)}`,
    ),
    check('leads_whatsapp_lid_check', sql`whatsapp_lid IS NULL OR whatsapp_lid ~ '^[0-9]{5,25}$'`),
    check(
      'leads_status_changed_source_check',
      sql`status_changed_source IS NULL OR ${inList('status_changed_source', LEAD_STATUS_CHANGE_SOURCES)}`,
    ),
    // Identidad: teléfono (o LID/BSUID) en WhatsApp; (canal, id del remitente) en
    // Instagram/Messenger.
    uniqueIndex('idx_leads_tenant_phone').on(t.tenantId, t.phone).where(sql`channel = 'whatsapp'`),
    uniqueIndex('idx_leads_tenant_whatsapp_lid')
      .on(t.tenantId, t.whatsappLid)
      .where(sql`whatsapp_lid IS NOT NULL`),
    uniqueIndex('idx_leads_tenant_whatsapp_bsuid')
      .on(t.tenantId, t.whatsappBsuid)
      .where(sql`whatsapp_bsuid IS NOT NULL`),
    uniqueIndex('idx_leads_tenant_channel_user')
      .on(t.tenantId, t.channel, t.channelUserId)
      .where(sql`channel_user_id IS NOT NULL`),
    index('idx_leads_phone_any_channel').on(t.tenantId, t.phone),
    index('idx_leads_assigned_to').on(t.assignedTo),
    // listado y tablero leen en el orden del índice (sin ordenar el tenant entero) y
    // los conteos por estado salen solo del índice. Reemplazan a `idx_leads_active`.
    // `search_text` al final (columna generada de la migración 0250, fuera de este esquema
    // para que ningún select() la devuelva): la búsqueda se evalúa sobre el índice, sin leer la
    // tabla. No altera el orden (`id` ya es único).
    // parciales (solo leads; los contactos que aún no responden no se listan ni cuentan).
    index('idx_leads_tenant_contact')
      .on(
        t.tenantId,
        t.lastContactAt.desc().nullsLast(),
        t.id.desc().nullsFirst(),
        sql`search_text`,
      )
      .where(sql`lead_since IS NOT NULL`),
    index('idx_leads_tenant_status_contact')
      .on(
        t.tenantId,
        t.status,
        t.lastContactAt.desc().nullsLast(),
        t.id.desc().nullsFirst(),
        sql`search_text`,
      )
      .where(sql`lead_since IS NOT NULL`),
    index('idx_leads_tenant_created')
      .on(t.tenantId, t.createdAt.desc().nullsLast(), t.id.desc().nullsFirst())
      .where(sql`lead_since IS NOT NULL`),
  ],
)

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id').references(() => whatsappGroups.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('active'),
    context: jsonb('context').notNull().default({}),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    botPaused: boolean('bot_paused').notNull().default(false),
    botPausedAt: timestamp('bot_paused_at', { withTimezone: true }),
    botPausedReason: text('bot_paused_reason'),
    /**
     * resumen para la bandeja, mantenido por el trigger `messages → conversations`
     * (migración 0301): último mensaje (fecha, rol, vista previa ≤ 140) y último ENTRANTE del
     * cliente (fecha, vía y su proveedor: la ventana de 24 h de Meta solo cuenta Cloud API).
     */
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    lastMessageRole: text('last_message_role'),
    lastMessagePreview: text('last_message_preview'),
    lastInboundAt: timestamp('last_inbound_at', { withTimezone: true }),
    lastInboundProvider: text('last_inbound_provider'),
    lastInboundChannelId: uuid('last_inbound_channel_id').references(() => whatsappChannels.id, {
      onDelete: 'set null',
    }),
    /** Tomada por una persona (pausa el asistente sin reanudación automática). */
    takenBy: uuid('taken_by').references(() => users.id, { onDelete: 'set null' }),
    takenAt: timestamp('taken_at', { withTimezone: true }),
    /** Reapertura fuera de 24 h ya enviada (anti-spam; se limpia cuando el cliente escribe). */
    reopenSentAt: timestamp('reopen_sent_at', { withTimezone: true }),
    /** chat nuevo abierto por este asesor desde la bandeja (el cliente no escribió primero). */
    openedBy: uuid('opened_by').references(() => users.id, { onDelete: 'set null' }),
    /** "Eliminar chat" (borrado LÓGICO para el CRM; un admin lo recupera). */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
    /**
     * quién atiende (trigger `messages → conversations`, 0381): respuestas del Empleado IA
     * y de personas del equipo, la última (`ai|human`) y la última persona con usuario.
     */
    aiReplyCount: integer('ai_reply_count').notNull().default(0),
    humanReplyCount: integer('human_reply_count').notNull().default(0),
    lastReplyAt: timestamp('last_reply_at', { withTimezone: true }),
    lastReplyBy: text('last_reply_by'),
    lastHumanUserId: uuid('last_human_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  (t) => [
    check('conversations_status_check', inList('status', CONVERSATION_STATUSES)),
    check(
      'conversations_last_reply_by_check',
      sql`last_reply_by IS NULL OR last_reply_by IN ('ai', 'human')`,
    ),
    check(
      'conversations_last_message_role_check',
      sql`last_message_role IS NULL OR ${inList('last_message_role', MESSAGE_ROLES)}`,
    ),
    check(
      'conversations_last_message_preview_check',
      sql`last_message_preview IS NULL OR char_length(last_message_preview) <= 140`,
    ),
    index('idx_conversations_lead_id').on(t.leadId),
    index('idx_conversations_tenant_status').on(t.tenantId, t.status),
    // insignia "bot en pausa" del listado de leads (pocas filas: índice parcial).
    index('idx_conversations_paused')
      .on(t.tenantId, t.leadId)
      .where(sql`bot_paused AND status <> 'closed'`),
    // (0303): bandeja en el orden del índice (abiertas, tomadas por alguien, en pausa).
    index('idx_conversations_inbox_open')
      .on(t.tenantId, t.lastMessageAt.desc().nullsLast(), t.id.desc().nullsFirst())
      .where(sql`status <> 'closed'`),
    index('idx_conversations_inbox_taken')
      .on(t.tenantId, t.takenBy, t.lastMessageAt.desc().nullsLast())
      .where(sql`taken_by IS NOT NULL`),
    index('idx_conversations_inbox_paused')
      .on(t.tenantId, t.lastMessageAt.desc().nullsLast())
      .where(sql`bot_paused AND status <> 'closed'`),
    // chats eliminados (lista de recuperación del admin; pocas filas).
    index('idx_conversations_deleted')
      .on(t.tenantId, t.deletedAt)
      .where(sql`deleted_at IS NOT NULL`),
    check('conversations_lead_or_group_check', sql`(lead_id IS NULL) <> (group_id IS NULL)`),
    uniqueIndex('conversations_group_key').on(t.groupId).where(sql`group_id IS NOT NULL`),
  ],
)

export const messages = pgTable(
  'messages',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    whatsappMessageId: text('whatsapp_message_id'),
    tokensUsed: integer('tokens_used').notNull().default(0),
    /** Usuario del dashboard que respondió a mano (null = bot o cliente). */
    senderUserId: uuid('sender_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Estado de entrega de mensajes salientes (null en entrantes). */
    deliveryStatus: text('delivery_status'),
    /** Multimedia recibida (guardada en storage) y su tipo (`image|audio|video|document`). */
    mediaUrl: text('media_url'),
    mediaType: text('media_type'),
    /** Escrito por una persona desde la app del proveedor (Instagram/Messenger `is_echo` ajeno). */
    humanViaProvider: boolean('human_via_provider').notNull().default(false),
    /** vía (`whatsapp_channels`) por la que entró o salió; nulo en lo histórico. */
    channelId: uuid('channel_id').references(() => whatsappChannels.id, { onDelete: 'set null' }),
    /** mensaje rico (MESSAGE_KINDS; null = histórico, se deduce de `media_type`). */
    kind: text('kind'),
    /** multimedia (original, versiones web, dimensiones, duración, onda, pie de foto). */
    media: jsonb('media'),
    /** ubicación, contactos (vCard) y vista previa del enlace. */
    details: jsonb('details'),
    /** mensaje citado (en el CRM) y su id en el proveedor si aún no se conoce. */
    replyToId: uuid('reply_to_id'),
    replyToExternalId: text('reply_to_external_id'),
    reactions: jsonb('reactions').notNull().default([]),
    forwarded: boolean('forwarded').notNull().default(false),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    /** Eliminado para todos (`customer` | `team`); el contenido se conserva para el admin. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: text('deleted_by'),
    /** Eliminado «para mí»: oculto en el CRM, recuperable por un admin. */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    hiddenBy: uuid('hidden_by'),
    /**
     * por dónde se eliminó (`customer` = el cliente; `phone` = un asesor desde el celular;
     * `crm` = desde el CRM, con `deleted_by_user_id`). El contenido se CONSERVA (trazabilidad).
     */
    deletedVia: text('deleted_via'),
    deletedByUserId: uuid('deleted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /**
     * acción del CRM en curso hacia el proveedor (`edit` | `delete`). El eco del webhook
     * (que puede llegar antes de que el CRM guarde) no se registra como hecho «desde el celular».
     */
    pendingAction: text('pending_action'),
    pendingActionAt: timestamp('pending_action_at', { withTimezone: true }),
    author: jsonb('author'),
    /** «Info del mensaje» (enviado, entregado y leído con hora). */
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('messages_role_check', inList('role', MESSAGE_ROLES)),
    check('messages_kind_check', sql`kind IS NULL OR ${inList('kind', MESSAGE_KINDS)}`),
    check(
      'messages_deleted_by_check',
      sql`deleted_by IS NULL OR deleted_by IN ('customer', 'team')`,
    ),
    check(
      'messages_deleted_via_check',
      sql`deleted_via IS NULL OR deleted_via IN ('customer', 'phone', 'crm')`,
    ),
    check(
      'messages_pending_action_check',
      sql`pending_action IS NULL OR pending_action IN ('edit', 'delete')`,
    ),
    // estados, ediciones y borrados del proveedor llegan por su id (webhook).
    index('idx_messages_tenant_provider_id')
      .on(t.tenantId, t.whatsappMessageId)
      .where(sql`whatsapp_message_id IS NOT NULL`),
    check(
      'messages_delivery_status_check',
      sql`delivery_status IS NULL OR ${inList('delivery_status', MESSAGE_DELIVERY_STATUSES)}`,
    ),
    // incluye `id` (desempate del orden del historial) y `tenant_id` (la condición de RLS
    // entra en el MISMO recorrido: sin él, el planificador cruzaba el índice por tenant entero).
    index('idx_messages_conversation_created').on(
      t.conversationId,
      t.tenantId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    index('idx_messages_tenant_created').on(t.tenantId, t.createdAt),
  ],
)

/**
 * Contexto persistido del bot por conversación (reemplaza el `context_store` en memoria
 * del bot v1, que colisionaba entre tenants por usar solo el teléfono como clave).
 */
export const conversationContext = pgTable('conversation_context', {
  conversationId: uuid('conversation_id')
    .primaryKey()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  shownPropertyIds: uuid('shown_property_ids').array().notNull().default(sql`'{}'::uuid[]`),
  /** `{ [propertyId]: isoTimestamp }` de las propiedades cuyas fotos ya se enviaron. */
  mediaSent: jsonb('media_sent').notNull().default({}),
  /** Última búsqueda (filtros) para continuar "muéstrame más". */
  lastSearch: jsonb('last_search'),
  /** Fecha del último mensaje del cliente ya respondido por el bot (buffer/debounce). */
  lastProcessedAt: timestamp('last_processed_at', { withTimezone: true }),
  /**
   * último «escribiendo…» del cliente (presencia de WhatsApp por QR); null al dejar de
   * escribir. La ventana antes de responder espera hasta su máximo si llegó tras su último mensaje.
   */
  customerTypingAt: timestamp('customer_typing_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * Memoria del asistente por lead (sin pérdida): resumen acumulado de lo conversado fuera de la
 * ventana reciente + perfil estructurado (presupuesto, operación, zonas, tipo, habitaciones,
 * fechas, objeciones, propiedades vistas/descartadas). La escribe solo el pipeline del bot
 * (`messaging/memory.ts`); el texto literal sigue en `messages` (herramienta `consultar_historial`).
 */
export const leadMemory = pgTable(
  'lead_memory',
  {
    leadId: uuid('lead_id')
      .primaryKey()
      .references(() => leads.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    summary: text('summary'),
    /** `created_at` del último mensaje incluido en el resumen (null = nada resumido). */
    summarizedThrough: timestamp('summarized_through', { withTimezone: true }),
    summarizedMessages: integer('summarized_messages').notNull().default(0),
    profile: jsonb('profile').notNull().default({}),
    ...timestamps(),
  },
  (t) => [index('idx_lead_memory_tenant').on(t.tenantId)],
)

export const leadPropertyViews = pgTable(
  'lead_property_views',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id, { onDelete: 'cascade' }),
    viewedAt: timestamp('viewed_at', { withTimezone: true }).notNull().defaultNow(),
    source: text('source').notNull().default('manual'),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('lead_property_views_lead_id_property_id_key').on(t.leadId, t.propertyId),
    index('idx_lead_property_views_property').on(t.propertyId),
    index('idx_lead_property_views_tenant_viewed').on(t.tenantId, t.viewedAt.desc()),
  ],
)

/**
 * Fusión manual de leads: un mismo cliente que escribió por WhatsApp e Instagram (o
 * Messenger) se une desde el panel, con confirmación y auditoría; NUNCA automática. Todo lo del
 * lead fusionado (conversaciones, memoria, citas, escalaciones, vistas, sugerencias de cierre,
 * solicitudes de titulares; ) pasa al principal; sus autorizaciones se leen por este alias
 * (evidencia inmutable: `consents/subjects.ts`) y el
 * fusionado se borra; esta fila conserva su IDENTIDAD de canal (alias): cuando vuelva a escribir
 * por ese canal, el pipeline lo atiende como el lead principal (no crea uno nuevo).
 */
export const leadMerges = pgTable(
  'lead_merges',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    primaryLeadId: uuid('primary_lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    /** Id del lead que se fusionó (ya no existe: sin FK). */
    mergedLeadId: uuid('merged_lead_id').notNull(),
    /** Identidad de canal del fusionado (alias para el pipeline). */
    channel: text('channel').notNull(),
    channelUserId: text('channel_user_id'),
    channelHandle: text('channel_handle'),
    contactChannelId: uuid('contact_channel_id').references(() => whatsappChannels.id, {
      onDelete: 'set null',
    }),
    phone: text('phone'),
    /** LID/BSUID de WhatsApp del fusionado (alias: su próximo mensaje llega al principal). */
    whatsappLid: text('whatsapp_lid'),
    whatsappBsuid: text('whatsapp_bsuid'),
    mergedName: text('merged_name'),
    /** Qué se movió (conteos), para el historial del lead. */
    moved: jsonb('moved').notNull().default({}),
    mergedBy: uuid('merged_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    check('lead_merges_channel_check', inList('channel', CHANNEL_TYPES)),
    check('lead_merges_not_self_check', sql`primary_lead_id <> merged_lead_id`),
    // Alias únicos: una identidad de canal apunta a UN solo lead principal.
    uniqueIndex('idx_lead_merges_tenant_channel_user')
      .on(t.tenantId, t.channel, t.channelUserId)
      .where(sql`channel_user_id IS NOT NULL`),
    uniqueIndex('idx_lead_merges_tenant_phone')
      .on(t.tenantId, t.phone)
      .where(sql`channel = 'whatsapp' AND phone IS NOT NULL`),
    uniqueIndex('idx_lead_merges_tenant_whatsapp_lid')
      .on(t.tenantId, t.whatsappLid)
      .where(sql`whatsapp_lid IS NOT NULL`),
    uniqueIndex('idx_lead_merges_tenant_whatsapp_bsuid')
      .on(t.tenantId, t.whatsappBsuid)
      .where(sql`whatsapp_bsuid IS NOT NULL`),
    index('idx_lead_merges_primary').on(t.primaryLeadId),
  ],
)
