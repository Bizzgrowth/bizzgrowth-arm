import { CONTACT_AVATAR_STATUSES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { check, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { id, inList, timestamps } from './common'
import { leads } from './leads'
import { tenants } from './tenants'

/**
 * Foto de perfil del contacto guardada en NUESTRO almacenamiento (no el enlace del CDN de
 * WhatsApp, que caduca en días). Una fila por lead (la identidad del contacto: teléfono, LID o
 * BSUID vive en el lead). Archivos privados bajo `<tenant>/contact-avatars/<lead>/` (fuera de
 * `/media`: solo se sirven por `GET /v1/inbox/:id/avatar` con permiso). Los procesa el servicio
 * `media` (miniatura 128 px y grande ≤ 640 px en WebP). Ver CANALES-Y-BANDEJA.md §17.
 */
export const contactAvatars = pgTable(
  'contact_avatars',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('none'),
    /** SHA-256 (hex) de la foto descargada: si no cambió, no se reescribe nada. */
    sourceHash: text('source_hash'),
    /** Foto tal como llegó, mientras el servicio `media` la convierte (después se borra). */
    sourceKey: text('source_key'),
    thumbKey: text('thumb_key'),
    fullKey: text('full_key'),
    /** Última consulta al proveedor (refresco cada ~3 días). */
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    /** Último encolado del refresco (deduplicación por contacto). */
    requestedAt: timestamp('requested_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('idx_contact_avatars_lead').on(t.leadId),
    check('contact_avatars_status_check', inList('status', CONTACT_AVATAR_STATUSES)),
    check('contact_avatars_hash_check', sql`source_hash IS NULL OR source_hash ~ '^[0-9a-f]{64}$'`),
  ],
)
