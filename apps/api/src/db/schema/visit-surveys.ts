import { VISIT_SURVEY_STATUSES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { check, index, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { appointments } from './appointments'
import { id, inList, timestamps } from './common'
import { leads } from './leads'
import { properties } from './properties'
import { tenants, users } from './tenants'

/*
 * Encuesta de satisfacción después de una visita REALIZADA (RECORDATORIOS-MATRIZ.md §7).
 * UNA fila por cita (`appointment_id` único): la base garantiza «una vez por cita» aunque dos
 * workers corran a la vez. `status`: `sent` (se preguntó), `answered` (calificó), `skipped` (no
 * se le pudo escribir por una regla permanente: excluido, equipo, spam, chat tomado, ventana de
 * Meta sin plantilla; el motivo en `skip_reason`). El asesor y el inmueble se copian de la cita al
 * enviar (los reportes por asesor y por inmueble no cambian si la cita se reasigna después).
 * RLS (custom, 0507): lee el equipo; escribe el sistema (Empleado IA).
 */
export const visitSurveys = pgTable(
  'visit_surveys',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    appointmentId: uuid('appointment_id')
      .notNull()
      .unique('visit_surveys_appointment_key')
      .references(() => appointments.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    propertyId: uuid('property_id').references(() => properties.id, { onDelete: 'set null' }),
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('sent'),
    skipReason: text('skip_reason'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    rating: smallint('rating'),
    comment: text('comment'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check('visit_surveys_status_check', inList('status', VISIT_SURVEY_STATUSES)),
    check('visit_surveys_rating_check', sql`rating IS NULL OR (rating BETWEEN 1 AND 5)`),
    check('visit_surveys_comment_check', sql`comment IS NULL OR char_length(comment) <= 1000`),
    index('idx_visit_surveys_lead').on(t.leadId, t.sentAt.desc()),
    index('idx_visit_surveys_tenant_answered')
      .on(t.tenantId, t.answeredAt)
      .where(sql`rating IS NOT NULL`),
  ],
)
