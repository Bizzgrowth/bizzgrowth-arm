import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from './common'
import { leads } from './leads'
import { tenants, users } from './tenants'

/**
 * notas del equipo sobre un lead, una por entrada, con quién la escribió y cuándo. Solo se
 * agregan y se borran (no se editan: así el autor y la fecha son confiables). `author_name` guarda
 * el nombre de quien escribió al momento de la nota: si esa persona se elimina (`author_id` pasa a
 * NULL) la nota conserva su firma. El campo libre `leads.notes` sigue existiendo (nota general
 * del perfil, la que se escribe en el formulario y la importación).
 */
export const leadNotes = pgTable(
  'lead_notes',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('lead_notes_body_check', sql`char_length(body) BETWEEN 1 AND 2000`),
    index('idx_lead_notes_lead').on(t.leadId, t.createdAt.desc()),
    index('idx_lead_notes_tenant').on(t.tenantId),
  ],
)
