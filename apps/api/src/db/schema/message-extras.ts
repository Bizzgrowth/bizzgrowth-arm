import { sql } from 'drizzle-orm'
import { check, index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from './common'
import { conversations, messages } from './leads'
import { tenants, users } from './tenants'

/**
 * Mensajes destacados (estrella). PERSONAL de cada usuario, como en WhatsApp: no ensucia
 * la vista del resto del equipo (lo importante para todos va en notas internas o escalaciones).
 * RLS (0336): cada usuario solo ve y escribe sus filas (`app.user_id`), como `conversation_reads`.
 */
export const messageStars = pgTable(
  'message_stars',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.messageId], name: 'message_stars_pkey' }),
    index('idx_message_stars_user_created').on(t.userId, t.createdAt.desc()),
    index('idx_message_stars_message').on(t.messageId),
  ],
)

/**
 * Historial de un mensaje (auditoría): el texto ANTERIOR a cada edición, eliminación,
 * ocultado o restauración, de quien sea (cliente o equipo). Solo lo lee el admin
 * (`conversations:moderate`); nadie lo edita ni lo borra (solo la cascada del mensaje/tenant).
 */
export const messageRevisions = pgTable(
  'message_revisions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    actor: text('actor').notNull(),
    actorUserId: uuid('actor_user_id'),
    content: text('content').notNull(),
    /** por dónde (`customer` cliente · `phone` asesor desde el celular · `crm`). */
    via: text('via'),
    createdAt: createdAt(),
  },
  (t) => [
    check('message_revisions_action_check', sql`action IN ('edit', 'delete', 'hide', 'restore')`),
    check('message_revisions_actor_check', sql`actor IN ('customer', 'team')`),
    check('message_revisions_via_check', sql`via IS NULL OR via IN ('customer', 'phone', 'crm')`),
    index('idx_message_revisions_message').on(t.messageId, t.createdAt),
  ],
)
