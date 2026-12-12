import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, id, timestamps } from './common'
import { tenants, users } from './tenants'

/*
 * Agenda de cada asesor (ASISTENTE-CONFIGURABLE.md §7.1). Franjas semanales con la MISMA
 * forma que `owner_availability` (sin franjas = horario del equipo) y bloqueos puntuales
 * (vacaciones, reuniones). RLS (0326): lee todo el equipo; escribe el admin o el propio asesor.
 */

export const advisorAvailability = pgTable(
  'advisor_availability',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    dayOfWeek: smallint('day_of_week').notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    check('advisor_availability_check', sql`end_time > start_time`),
    check('advisor_availability_day_of_week_check', sql`day_of_week >= 0 AND day_of_week <= 6`),
    index('idx_advisor_availability_user').on(t.tenantId, t.userId).where(sql`is_active = true`),
  ],
)

export const advisorBlocks = pgTable(
  'advisor_blocks',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    check('advisor_blocks_range_check', sql`ends_at > starts_at`),
    index('idx_advisor_blocks_user_ends').on(t.tenantId, t.userId, t.endsAt),
  ],
)
