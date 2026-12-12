import { COPILOT_PAIRING_STATUSES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth'
import { id, inList } from './common'
import { copilotMembers } from './copilot'
import { tenants } from './tenants'

const tz = { withTimezone: true } as const

/**
 * CÓDIGOS DE VINCULACIÓN del copiloto (prueba de posesión del WhatsApp de una persona
 * autorizada cuando WhatsApp oculta su número). Se guarda solo el HMAC-SHA-256 del código (clave
 * derivada del secreto del servidor, con la inmobiliaria), nunca el código en claro. Uno vigente
 * por persona: generar otro invalida el anterior (`revoked`). Vale 15 minutos y se usa una vez.
 * Los crea el admin (RLS); el pipeline los canjea como sistema.
 */
export const copilotPairingCodes = pgTable(
  'copilot_pairing_codes',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => copilotMembers.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', tz).notNull(),
    usedAt: timestamp('used_at', tz),
    createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  },
  (t) => [
    check('copilot_pairing_codes_status_check', inList('status', COPILOT_PAIRING_STATUSES)),
    check('copilot_pairing_codes_hash_check', sql`code_hash ~ '^[0-9a-f]{64}$'`),
    uniqueIndex('copilot_pairing_codes_one_pending_key')
      .on(t.memberId)
      .where(sql`status = 'pending'`),
    uniqueIndex('copilot_pairing_codes_pending_hash_key')
      .on(t.tenantId, t.codeHash)
      .where(sql`status = 'pending'`),
    index('idx_copilot_pairing_codes_tenant').on(t.tenantId, t.createdAt),
  ],
)
