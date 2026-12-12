import { AI_CHAIN_MAX, AI_PROVIDERS } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { inList, timestamps } from './common'

const tz = { withTimezone: true } as const
/** USD por millón de tokens: hasta 6 decimales (los precios en caché bajan de 1 centavo). */
const pricePerMTok = (name: string) => numeric(name, { precision: 15, scale: 6, mode: 'number' })

/*
 * PROVEEDORES DE IA DE LA PLATAFORMA (docs/arquitectura/IA-PROVEEDORES.md). Tablas
 * de PLATAFORMA (sin `tenant_id`): la plataforma paga los modelos. RLS forzada SIN políticas:
 * solo `app_admin` (`withSystem`, consola del superadministrador y el turno del asistente) las
 * lee o escribe (migración 0331).
 */

/**
 * Un proveedor por fila (las 4 filas las siembra la migración). La clave va CIFRADA con
 * `APP_ENCRYPTION_KEY` (AES-256-GCM, AAD `platform:ai-provider:<proveedor>`); para mostrarla
 * solo se guardan sus últimos 4 caracteres.
 */
export const aiProviders = pgTable(
  'ai_providers',
  {
    provider: text('provider').primaryKey(),
    apiKeyEncrypted: text('api_key_encrypted'),
    keyLast4: text('key_last4'),
    enabled: boolean('enabled').notNull().default(true),
    /** Dirección propia de la API (null = la oficial). Solo https. */
    baseUrl: text('base_url'),
    /** Última validación correcta de la clave (listado de modelos en vivo). */
    verifiedAt: timestamp('verified_at', tz),
    /** Último error propio (nunca el cuerpo del proveedor ni la clave). */
    lastError: text('last_error'),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  () => [
    check('ai_providers_provider_check', inList('provider', AI_PROVIDERS)),
    check(
      'ai_providers_key_check',
      sql`(api_key_encrypted IS NULL) = (key_last4 IS NULL) AND (key_last4 IS NULL OR length(key_last4) <= 4)`,
    ),
    check('ai_providers_base_url_check', sql`base_url IS NULL OR base_url LIKE 'https://%'`),
  ],
)

/**
 * La cadena de respaldo: posición 1 = principal; si falla, responde la 2, luego la 3 y la 4.
 * Sin filas = la IA usa su configuración por variables de entorno.
 */
export const aiRouting = pgTable(
  'ai_routing',
  {
    position: smallint('position').primaryKey(),
    provider: text('provider')
      .notNull()
      .references(() => aiProviders.provider, { onDelete: 'restrict' }),
    model: text('model').notNull(),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  () => [
    check('ai_routing_position_check', sql.raw(`position BETWEEN 1 AND ${AI_CHAIN_MAX}`)),
    check('ai_routing_model_check', sql`length(model) BETWEEN 1 AND 200`),
  ],
)

/**
 * Precio por modelo (USD por 1M de tokens). Nulo = sin precio (la consola pide editarlo; el
 * gasto lo cuenta como 0 y lo informa aparte). Los siembra la migración 0332 con su fuente.
 */
export const aiModelPrices = pgTable(
  'ai_model_prices',
  {
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    inputPerMTok: pricePerMTok('input_per_mtok'),
    cachedInputPerMTok: pricePerMTok('cached_input_per_mtok'),
    outputPerMTok: pricePerMTok('output_per_mtok'),
    sourceUrl: text('source_url'),
    verifiedAt: date('verified_at'),
    note: text('note'),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.model] }),
    check('ai_model_prices_provider_check', inList('provider', AI_PROVIDERS)),
    check(
      'ai_model_prices_nonnegative_check',
      sql`coalesce(input_per_mtok, 0) >= 0 AND coalesce(cached_input_per_mtok, 0) >= 0 AND coalesce(output_per_mtok, 0) >= 0`,
    ),
  ],
)

/**
 * tasa USD→COP que fija el administrador de plataforma (UNA fila, id = 1) para mostrar el
 * equivalente en pesos del gasto de la IA. No se consulta ningún servicio externo de tasas.
 */
export const aiFxRate = pgTable(
  'ai_fx_rate',
  {
    id: smallint('id').primaryKey().default(1),
    usdCop: numeric('usd_cop', { precision: 12, scale: 4, mode: 'number' }).notNull(),
    rateDate: date('rate_date').notNull(),
    updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  () => [
    check('ai_fx_rate_single_check', sql`id = 1`),
    check('ai_fx_rate_positive_check', sql`usd_cop > 0`),
  ],
)
