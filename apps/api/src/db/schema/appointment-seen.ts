import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenants, users } from './tenants'

/**
 * Marca PERSONAL «visto hasta» de las citas (contador «nuevas» de «Citas» en el menú).
 * Una fila por usuario (cada usuario es de un solo tenant). Al abrir Citas la web la adelanta
 * hasta el cambio más reciente que mostró; nunca retrocede. Sin fila, las citas nuevas se cuentan
 * desde que existe la cuenta.
 *
 * RLS (0361): como `conversation_reads`, cada usuario solo ve y escribe SU fila (`app.user_id`),
 * con cualquier rol que vea citas; nadie más la lee (ni reportes ni el portal).
 */
export const appointmentSeen = pgTable('appointment_seen', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull(),
})
