import {
  PLATFORM_PROPERTY_RANGES,
  PLATFORM_REQUEST_STATUSES,
  PLATFORM_ROLES,
} from '@inmobiliaria/contracts'
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth'
import { createdAt, id, inList, timestamps } from './common'

const tz = { withTimezone: true } as const

/**
 * Solicitudes de inmobiliarias que quieren publicar en el portal. Tabla de
 * PLATAFORMA: sin `tenant_id` (aún no hay inmobiliaria). NO es un registro: no hay contraseña
 * ni cuenta; la plataforma revisa, acuerda el servicio y crea la cuenta desde la consola.
 * RLS habilitada y forzada SIN políticas: solo `app_admin` (`withSystem`) la lee o escribe.
 * Columnas del formulario público (agente del portal, migraciones 0060/0061) + revisión de la
 * plataforma (`notes`, `reviewed_by`, `reviewed_at`, migración 0070).
 */
export const partnerRequests = pgTable(
  'partner_requests',
  {
    id: id(),
    companyName: text('company_name').notNull(),
    nit: text('nit'),
    contactName: text('contact_name').notNull(),
    contactRole: text('contact_role'),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    cities: text('cities').notNull(),
    propertyRange: text('property_range').notNull(),
    siteOrSocial: text('site_or_social'),
    message: text('message'),
    status: text('status').notNull().default('new'),
    /** Momento en que se aceptó el tratamiento de datos (Ley 1581 de 2012). */
    consentAt: timestamp('consent_at', tz).notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    /** Notas internas de la plataforma (nunca las ve la inmobiliaria). */
    notes: text('notes'),
    /** Último superadministrador que cambió el estado (si se borra su usuario queda null). */
    reviewedBy: uuid('reviewed_by').references(() => user.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', tz),
    ...timestamps(),
  },
  (t) => [
    index('idx_partner_requests_status_created').on(t.status, t.createdAt.desc()),
    index('idx_partner_requests_email').on(t.email),
    check('partner_requests_status_check', inList('status', PLATFORM_REQUEST_STATUSES)),
    check(
      'partner_requests_property_range_check',
      inList('property_range', PLATFORM_PROPERTY_RANGES),
    ),
  ],
)

/**
 * Superadministradores de la PLATAFORMA. Separado de `users.role` (roles de una
 * inmobiliaria): un usuario de Better Auth con fila aquí (y sin `revoked_at`) puede usar la
 * consola `/platform/*` si además tiene la verificación en dos pasos activa.
 * Se escribe SOLO con la CLI del servidor (`npm run plataforma:admin`, rol dueño `inmo_owner`):
 * `app_admin` (la API) solo puede LEERLA (migración 0071), así que ningún fallo de la API puede
 * conceder el rol.
 */
export const platformAdmins = pgTable(
  'platform_admins',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('superadmin'),
    /** Quién/cómo se concedió (texto libre de la CLI, p. ej. `cli:usuario@servidor`). */
    grantedBy: text('granted_by').notNull(),
    createdAt: createdAt(),
    revokedAt: timestamp('revoked_at', tz),
  },
  () => [check('platform_admins_role_check', inList('role', PLATFORM_ROLES))],
)
