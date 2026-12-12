import { createAuth } from './auth/better-auth'
import { createLockoutStore } from './auth/lockout-store'
import type { Env } from './config/env'
import type { AppDeps } from './context'
import { createDb, createSqlClient, type Db } from './db/client'
import { createDataAccess } from './db/tenant'
import {
  createEmailService,
  defaultFrom,
  type EmailTransport,
  smtpTransportFromEnv,
} from './integrations/email'
import { createIntegrationsRuntime, type IntegrationsOverrides } from './integrations/runtime'
import { createStorageFromEnv, type StorageService } from './integrations/storage'
import { createCipher } from './lib/crypto'
import type { Logger } from './lib/logger'
import { createRedis, type RedisHandle } from './lib/redis/client'
import { MemoryRateLimitStore, RateLimiter, type RateLimitStore } from './middleware/rate-limit'
import { PostgresRateLimitStore } from './middleware/rate-limit-postgres'
import { FailoverRateLimitStore } from './middleware/rate-limit-redis'
import { listenPublicCatalogChanges } from './modules/public/response-cache'
import { createRealtimeHub } from './realtime/hub'

export interface DepsOverrides {
  /** Transporte de correo (pruebas: en memoria). `null` = "no configurado". */
  emailTransport?: EmailTransport | null
  storage?: StorageService
  /** Tamaño de los pools (pruebas: menos conexiones). */
  pool?: { app?: number; admin?: number }
  /** Integraciones simuladas (fetch, IA, proveedores de WhatsApp, cola, reloj). */
  integrations?: IntegrationsOverrides
  /** Conexión a Redis ya creada (pruebas); por defecto se crea con REDIS_URL. */
  redis?: RedisHandle
}

/** `RATE_LIMIT_STORE` (por defecto `postgres` en producción y `memory` en el resto). */
export function rateLimitStoreKind(env: Env): 'memory' | 'postgres' {
  return env.RATE_LIMIT_STORE ?? (env.NODE_ENV === 'production' ? 'postgres' : 'memory')
}

/**
 * Almacén del limitador: el de `RATE_LIMIT_STORE` y, con Redis, Redis delante y ese de
 * respaldo (si Redis no responde, se sigue limitando con PostgreSQL en producción).
 */
function createRateLimitStore(
  env: Env,
  adminDb: Db,
  logger: Logger,
  redis: RedisHandle | undefined,
): RateLimitStore {
  const base =
    rateLimitStoreKind(env) === 'postgres'
      ? new PostgresRateLimitStore(adminDb, { logger })
      : new MemoryRateLimitStore()
  return redis ? new FailoverRateLimitStore(redis, base) : base
}

/**
 * Construye todas las dependencias reales (pools, Better Auth, correo, storage, SSE…).
 * Lo usan `index.ts` (servidor) y las pruebas de integración (con `overrides`).
 */
export function createDeps(env: Env, logger: Logger, overrides: DepsOverrides = {}) {
  const app = createDb(env.DATABASE_URL, { max: overrides.pool?.app ?? env.DB_POOL_APP_MAX })
  const admin = createDb(env.DATABASE_ADMIN_URL, {
    max: overrides.pool?.admin ?? env.DB_POOL_ADMIN_MAX,
  })
  // Conexión dedicada para LISTEN (postgres.js reserva una conexión para las suscripciones).
  const listenClient = createSqlClient(env.DATABASE_URL, { max: 1 })
  const email = createEmailService({
    from: defaultFrom(env),
    transport:
      overrides.emailTransport !== undefined ? overrides.emailTransport : smtpTransportFromEnv(env),
    logger,
  })
  const realtime = createRealtimeHub(listenClient, logger)
  listenPublicCatalogChanges(listenClient, logger)
  const storage = overrides.storage ?? createStorageFromEnv(env, logger)
  // Redis: opcional; la conexión es en segundo plano y, mientras no esté, todo va al
  // respaldo (PostgreSQL). Nunca impide arrancar.
  const redis = overrides.redis ?? (env.REDIS_URL ? createRedis(env.REDIS_URL, logger) : undefined)
  const rateLimitStore = createRateLimitStore(env, admin.db, logger, redis)
  const lockouts = createLockoutStore(admin.db, redis)
  const deps: AppDeps = {
    env,
    logger,
    dbs: { app: app.db, admin: admin.db },
    data: createDataAccess({ app: app.db, admin: admin.db }),
    ping: app.ping,
    auth: createAuth({ env, adminDb: admin.db, email, logger, rateLimitStore, lockouts }),
    email,
    storage,
    realtime,
    cipher: createCipher(env.APP_ENCRYPTION_KEY, env.APP_ENCRYPTION_KEY_PREVIOUS),
    rateLimiter: new RateLimiter({
      enabled: env.RATE_LIMIT_ENABLED,
      windowSeconds: env.RATE_LIMIT_WINDOW_SECONDS,
      store: rateLimitStore,
    }),
    integrations: createIntegrationsRuntime({ env, storage, logger }, overrides.integrations),
    ...(redis ? { redis } : {}),
  }
  const close = async () => {
    await realtime.close()
    await Promise.allSettled([
      app.close(),
      admin.close(),
      listenClient.end({ timeout: 5 }),
      ...(redis ? [redis.close()] : []),
    ])
  }
  return { deps, close }
}
