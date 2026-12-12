import type { ApiKeyScope, TenantPlan, UserRole } from '@inmobiliaria/contracts'
import type { Auth } from './auth/better-auth'
import type { Env } from './config/env'
import type { Db, Tx } from './db/client'
import type { DataAccess, TxOptions } from './db/tenant'
import type { EmailService } from './integrations/email'
import type { IntegrationsRuntime } from './integrations/runtime'
import type { StorageService } from './integrations/storage'
import type { Cipher } from './lib/crypto'
import type { Logger } from './lib/logger'
import type { RedisHandle } from './lib/redis/client'
import type { RateLimiter } from './middleware/rate-limit'
import type { RealtimeHub } from './realtime/hub'

/**
 * Dependencias de la aplicación (un contenedor simple, sin magia). `createApp` las recibe y
 * cada módulo toma lo que necesita. En pruebas se sustituyen por dobles (email falso, storage
 * temporal, etc.).
 */
export interface AppDeps {
  env: Env
  logger: Logger
  /** Pools Drizzle: `app` = app_user (RLS), `admin` = app_admin (sistema, BYPASSRLS). */
  dbs: { app: Db; admin: Db }
  /** `withTenant` / `withSystem` enlazados a los pools. */
  data: DataAccess
  /** Salud de la base (para /health). */
  ping(): Promise<void>
  /**
   * Salud de la cola pg-boss (para /health; la fija `startJobs`). Sin definir mientras arranca o
   * en pruebas; `disabled` con JOBS_ENABLED=false.
   */
  jobsHealth?: () => 'ok' | 'error' | 'disabled'
  auth: Auth
  email: EmailService
  storage: StorageService
  realtime: RealtimeHub
  cipher: Cipher
  rateLimiter: RateLimiter
  /**
   * Redis, solo con REDIS_URL: limitador, bloqueos y anti-replay (con respaldo en
   * PostgreSQL) y contadores con TTL (`lib/redis/ttl-counters.ts`). `/health` informa su estado.
   */
  redis?: RedisHandle
  /** WhatsApp, IA, cola de trabajos y reloj (src/integrations/runtime.ts). */
  integrations: IntegrationsRuntime
}

/** Usuario autenticado de la petición (sesión de Better Auth + perfil de negocio). */
export interface AuthContext {
  userId: string
  sessionId: string
  sessionExpiresAt: Date
  email: string
  fullName: string
  role: UserRole
  tenant: { id: string; name: string; slug: string; logoUrl: string | null; plan: TenantPlan }
  /**
   * Presente si la petición usa una API key (`Authorization: Bearer imb_…`) en lugar de la
   * sesión. `userId` es entonces quien creó la clave y `role` el derivado de sus scopes
   * (`agent` si escribe, `read_only` si solo lee; nunca admin).
   */
  apiKey?: ApiKeyAuth
  /**
   * La política exige verificación en dos pasos a este usuario y aún no la configuró
   * (`settings.mfa_required_for` de su inmobiliaria o `AUTH_REQUIRE_MFA_FOR_ADMINS`):
   * `/v1/*` responde 403 MFA_SETUP_REQUIRED.
   */
  mfaSetupRequired?: boolean
  /** La política le exige 2FA (la tenga o no). */
  mfaRequired?: boolean
  /** Tiene la verificación en dos pasos activa (sesiones; con API key, sin definir). */
  twoFactorEnabled?: boolean
  /**
   * el cambio lo pidió una persona autorizada desde el copiloto de WhatsApp (no hay sesión).
   * `userId` es entonces el de su usuario del equipo si está vinculada, o vacío (`''`): ningún
   * servicio que use el copiloto sin usuario vinculado escribe `userId` (la auditoría usa
   * `copilot.userId`, que puede ser null). Ver modules/copilot/scope.ts.
   */
  copilot?: CopilotActor
}

export interface CopilotActor {
  memberId: string
  /** Nombre de la persona en la lista de autorizadas. */
  name: string
  /** Celular o LID con el que escribió (para la auditoría). */
  sender: string
  /** Usuario del equipo vinculado (null = sin usuario). */
  userId: string | null
}

export interface ApiKeyAuth {
  id: string
  name: string
  scopes: ApiKeyScope[]
  rateLimitPerMinute: number
  expiresAt: Date | null
}

/**
 * Acceso a datos ligado a la petición: cada llamada abre UNA transacción `withTenant` con el
 * contexto (tenant, usuario, rol) de la sesión → RLS aplica siempre. Patrón:
 *   const item = await c.var.db.run((tx) => repo.findById(tx, id))
 *   const list = await c.var.db.read((tx) => repo.list(tx, q))   // READ ONLY
 * No mantener la transacción abierta durante E/S externa (correo, storage, IA).
 */
export interface RequestDb {
  run<T>(fn: (tx: Tx) => Promise<T>, options?: TxOptions): Promise<T>
  read<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
}

export interface AppVariables {
  requestId: string
  log: Logger
  /** IP del cliente (respeta TRUST_PROXY). */
  clientIp: string
  /** Solo en rutas autenticadas (`requireAuth`). */
  auth: AuthContext
  db: RequestDb
}

export type AppEnv = { Variables: AppVariables }
