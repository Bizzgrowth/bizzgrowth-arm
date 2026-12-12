import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { id, timestamps } from './common'
import { tenants } from './tenants'
import { whatsappChannels } from './whatsapp'

/**
 * GRUPOS de WhatsApp donde está una línea por QR (Evolution), visibles en la Bandeja
 * (COPILOTO-REGLAS E4/X5). Un grupo es un chat del equipo, NO un cliente: nunca crea lead. Su
 * conversación es una fila de `conversations` con `group_id` (y `lead_id` nulo) y sus mensajes
 * van en `messages` con el autor de cada uno (`messages.author`), por el MISMO camino de la
 * Bandeja (multimedia, transcripción propia, citas, reacciones, ediciones y borrados).
 *
 * Una fila por (línea, grupo): dos líneas de la misma inmobiliaria en un mismo grupo son dos
 * chats (como en dos celulares); dos inmobiliarias nunca comparten fila (la línea es de una sola).
 * `name` = asunto del grupo (Evolution `/group/fetchAllGroups`), refrescado como máximo una vez al
 * día (`name_fetched_at`). La escribe el pipeline (rol de escritura); la leen los roles con Bandeja.
 * RLS y coherencia de inmobiliaria en 0491.
 */
export const whatsappGroups = pgTable(
  'whatsapp_groups',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => whatsappChannels.id, { onDelete: 'cascade' }),
    jid: text('jid').notNull(),
    name: text('name'),
    nameFetchedAt: timestamp('name_fetched_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    unique('whatsapp_groups_channel_jid_key').on(t.channelId, t.jid),
    index('idx_whatsapp_groups_tenant').on(t.tenantId),
    check('whatsapp_groups_jid_check', sql`jid LIKE '%@g.us' AND char_length(jid) <= 120`),
    check('whatsapp_groups_name_check', sql`name IS NULL OR char_length(name) <= 200`),
  ],
)
