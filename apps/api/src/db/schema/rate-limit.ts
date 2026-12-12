import { boolean, doublePrecision, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

const tz = { withTimezone: true } as const

/**
 * Límites de tasa compartidos entre réplicas de la API (`RATE_LIMIT_STORE=postgres`).
 * Token bucket: `tokens` fichas a la fecha `updated_at`; se recargan linealmente hasta la
 * capacidad. `full_at` = cuándo la cubeta estaría llena (desde ahí la fila equivale a no
 * tenerla y la limpieza la borra). Sin `tenant_id`: claves por IP, tenant, usuario o API key.
 * También respalda el limitador interno de Better Auth (`rateLimit.customStorage.consume`).
 * Tabla UNLOGGED con RLS forzada y sin políticas: solo `app_admin` (migración 0022).
 * Una consulta atómica por petición (`INSERT … ON CONFLICT … RETURNING`, ver
 * `middleware/rate-limit-postgres.ts`).
 */
export const rateLimitBuckets = pgTable(
  'rate_limit_buckets',
  {
    /** `<nombre>:<clave>` (p. ej. `ip:203.0.113.7`, `tenant:<uuid>`, `apikey:<uuid>`). */
    key: text('key').primaryKey(),
    tokens: doublePrecision('tokens').notNull(),
    /** La última petición se permitió (consumió ficha). */
    allowed: boolean('allowed').notNull(),
    updatedAt: timestamp('updated_at', tz).notNull(),
    fullAt: timestamp('full_at', tz).notNull(),
  },
  (t) => [index('idx_rate_limit_buckets_full_at').on(t.fullAt)],
)
