import { SPECIAL_DATE_KINDS, type WeekSlot } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { boolean, check, date, jsonb, pgTable, text, time, unique, uuid } from 'drizzle-orm/pg-core'
import { id, inList, timestamps } from './common'
import { tenants, users } from './tenants'

/*
 * Agenda configurable (ASISTENTE-CONFIGURABLE.md §7.4–7.5).
 *
 * `visit_schedules`: horario de visitas con nombre (sala de ventas, apartamento modelo, edificio)
 * que comparten varias propiedades (`properties.visit_schedule_id`). El modelo no tiene
 * «proyecto» ni «edificio»: un horario compartido evita repetirlo unidad por unidad. Franjas en
 * JSONB `[{dayOfWeek,startTime,endTime}]` (se reemplazan de una vez; las valida Zod, sin cruces).
 * RLS (custom): lee todo el equipo, escribe quien edita propiedades.
 *
 * `agenda_special_dates`: días cerrados (24 y 31 de diciembre) y aperturas especiales con horario
 * (un domingo de feria) de la inmobiliaria; una fila por fecha. RLS: lee el equipo, edita el admin.
 */

export const visitSchedules = pgTable(
  'visit_schedules',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slots: jsonb('slots').$type<WeekSlot[]>().notNull().default([]),
    /** Desactivado = las propiedades que lo usan quedan sin restricción propia (sin borrarlo). */
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    unique('visit_schedules_tenant_name_key').on(t.tenantId, t.name),
    check('visit_schedules_slots_is_array', sql`jsonb_typeof(slots) = 'array'`),
  ],
)

export const agendaSpecialDates = pgTable(
  'agenda_special_dates',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    kind: text('kind').notNull(),
    startTime: time('start_time'),
    endTime: time('end_time'),
    note: text('note'),
    /** Desactivada = no aplica a la agenda (se conserva para volver a activarla). */
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    unique('agenda_special_dates_tenant_date_key').on(t.tenantId, t.date),
    check('agenda_special_dates_kind_check', inList('kind', SPECIAL_DATE_KINDS)),
    check(
      'agenda_special_dates_hours_check',
      sql`(kind = 'closed' AND start_time IS NULL AND end_time IS NULL) OR (kind = 'open' AND start_time IS NOT NULL AND end_time > start_time)`,
    ),
    // La unicidad (tenant, fecha) ya sirve de índice para el rango de fechas de la agenda.
  ],
)
