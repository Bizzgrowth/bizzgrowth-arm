import { index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { createdAt } from './common'

/**
 * Caché de geocodificación y lugares cercanos. Datos públicos de OpenStreetMap, sin
 * `tenant_id`: la misma búsqueda sirve a todos los tenants y reduce las llamadas a los
 * proveedores (lo exigen sus políticas de uso). RLS habilitada y forzada SIN políticas: solo
 * la usa `app_admin` (`withSystem`). Las filas vencidas se purgan al escribir.
 */
export const geoCache = pgTable(
  'geo_cache',
  {
    /** `<tipo>:<proveedor>:<parámetros normalizados>`. */
    key: text('key').primaryKey(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('idx_geo_cache_expires').on(t.expiresAt)],
)
