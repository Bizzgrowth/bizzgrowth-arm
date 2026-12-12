import { CHANNEL_TYPES, INBOX_LABEL_COLORS } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, id, inList, timestamps } from './common'
import { conversations, leads } from './leads'
import { tenants, users } from './tenants'
import { whatsappNumbers } from './whatsapp'

/**
 * "Leído hasta" de cada usuario en cada conversación (estado PERSONAL de la bandeja).
 * Sin leer = `conversations.last_inbound_at > coalesce(last_read_at, '-infinity')` o
 * `marked_unread`. RLS (0301): cada usuario solo ve y escribe sus filas (`app.user_id`).
 * también fijado, archivado y "marcar como no leído" (personales, como en WhatsApp).
 */
export const conversationReads = pgTable(
  'conversation_reads',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
    /** Archivado hasta que el cliente vuelva a escribir (entrante posterior). */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    markedUnread: boolean('marked_unread').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.conversationId], name: 'conversation_reads_pkey' }),
    index('idx_conversation_reads_conversation').on(t.conversationId),
    index('idx_conversation_reads_pinned').on(t.userId).where(sql`pinned_at IS NOT NULL`),
  ],
)

/**
 * Contactos BLOQUEADOS desde la bandeja (por inmobiliaria). Identidad = canal + id del
 * contacto en ese canal (E.164 o `+lid…` en WhatsApp; IGSID/PSID en Instagram/Messenger). Sus
 * mensajes nuevos no entran al pipeline (no se guardan ni los ve la IA; queda la traza del
 * monitor). Distinto de `excluded_contacts` (Ley 1581 / "no me escriban"). `number_id` = línea
 * en cuyo proveedor también quedó bloqueado (`provider_synced`).
 */
export const contactBlocks = pgTable(
  'contact_blocks',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    contactId: text('contact_id').notNull(),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    numberId: uuid('number_id').references(() => whatsappNumbers.id, { onDelete: 'set null' }),
    providerSynced: boolean('provider_synced').notNull().default(false),
    reason: text('reason'),
    blockedBy: uuid('blocked_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('idx_contact_blocks_identity').on(t.tenantId, t.channel, t.contactId),
    index('idx_contact_blocks_lead').on(t.leadId),
    check('contact_blocks_channel_check', inList('channel', CHANNEL_TYPES)),
    check('contact_blocks_reason_check', sql`reason IS NULL OR char_length(reason) <= 300`),
  ],
)

/** Etiquetas de chat con color (editables por el admin). */
export const inboxLabels = pgTable(
  'inbox_labels',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('blue'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('idx_inbox_labels_name').on(t.tenantId, sql`lower(${t.name})`),
    check('inbox_labels_color_check', inList('color', INBOX_LABEL_COLORS)),
    check('inbox_labels_name_check', sql`char_length(name) BETWEEN 1 AND 40`),
  ],
)

export const conversationLabels = pgTable(
  'conversation_labels',
  {
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    labelId: uuid('label_id')
      .notNull()
      .references(() => inboxLabels.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.labelId], name: 'conversation_labels_pkey' }),
    index('idx_conversation_labels_label').on(t.labelId),
  ],
)

/** Respuestas rápidas ("/atajo" en el compositor), de toda la inmobiliaria. */
export const quickReplies = pgTable(
  'quick_replies',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    shortcut: text('shortcut').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('idx_quick_replies_shortcut').on(t.tenantId, t.shortcut),
    check('quick_replies_shortcut_check', sql`shortcut ~ '^[a-z0-9ñ_-]{1,24}$'`),
    check('quick_replies_body_check', sql`char_length(body) BETWEEN 1 AND 1000`),
  ],
)

/** Límites del anti-spam de la bandeja por inmobiliaria (sin fila = valores por defecto). */
export const inboxSettings = pgTable(
  'inbox_settings',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    proactiveMaxPer24h: integer('proactive_max_per_24h').notNull().default(2),
    newChatsPerDay: integer('new_chats_per_day').notNull().default(20),
    unansweredMax: integer('unanswered_max').notNull().default(2),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  () => [
    check('inbox_settings_proactive_check', sql`proactive_max_per_24h BETWEEN 1 AND 10`),
    check('inbox_settings_new_chats_check', sql`new_chats_per_day BETWEEN 1 AND 200`),
    check('inbox_settings_unanswered_check', sql`unanswered_max BETWEEN 1 AND 5`),
  ],
)
