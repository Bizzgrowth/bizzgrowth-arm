import { USER_ROLES, type UserRole } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Db, Tx } from './client'

/**
 * Contexto de seguridad de una petición. Se traslada a PostgreSQL como GUC locales a la
 * transacción (`app.tenant_id`, `app.user_id`, `app.role`, `app.actor`) que leen las políticas
 * RLS y los triggers.
 * Para claves M2M sin usuario: `userId: null` y el rol que corresponda a sus scopes
 * ('agent' si escribe, 'read_only' si solo lee).
 */
export interface TenantContext {
  tenantId: string
  userId: string | null
  role: UserRole
  /**
   * vía por la que llega el cambio cuando no es una persona en el panel (`app.actor`): el
   * Empleado IA (`assistant`), una API key (`api`) o los formularios públicos (`portal`). La lee
   * el trigger que anota el último cambio de cada cita (migración 0361).
   */
  actor?: TenantActor
}

export const TENANT_ACTORS = ['assistant', 'api', 'portal'] as const
export type TenantActor = (typeof TENANT_ACTORS)[number]

export interface TxOptions {
  /** Transacción READ ONLY (consultas de solo lectura, reportes). */
  readOnly?: boolean
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class InvalidTenantContextError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidTenantContextError'
  }
}

function assertContext(ctx: TenantContext): void {
  if (!UUID_RE.test(ctx.tenantId)) throw new InvalidTenantContextError('tenantId inválido')
  if (ctx.userId !== null && !UUID_RE.test(ctx.userId)) {
    throw new InvalidTenantContextError('userId inválido')
  }
  if (!USER_ROLES.includes(ctx.role)) throw new InvalidTenantContextError('rol inválido')
  if (ctx.actor !== undefined && !TENANT_ACTORS.includes(ctx.actor)) {
    throw new InvalidTenantContextError('vía inválida')
  }
}

/**
 * Ejecuta `fn` en una transacción del pool de `app_user` (sin BYPASSRLS) con el contexto
 * del tenant fijado. Es la ÚNICA forma en que la API debe tocar datos de un tenant.
 * Los `set_config(..., true)` mueren con la transacción: la conexión vuelve limpia al pool.
 */
export async function withTenant<T>(
  appDb: Db,
  ctx: TenantContext,
  fn: (tx: Tx) => Promise<T>,
  options: TxOptions = {},
): Promise<T> {
  assertContext(ctx)
  return appDb.transaction(
    async (tx) => {
      await tx.execute(
        sql`select set_config('app.tenant_id', ${ctx.tenantId}, true),
                   set_config('app.user_id', ${ctx.userId ?? ''}, true),
                   set_config('app.role', ${ctx.role}, true),
                   set_config('app.actor', ${ctx.actor ?? ''}, true)`,
      )
      return fn(tx)
    },
    options.readOnly ? { accessMode: 'read only' } : undefined,
  )
}

/**
 * Transacción con el pool de `app_admin` (BYPASSRLS). Solo para: auth (Better Auth),
 * registro de tenants, webhooks antes de conocer el tenant y jobs de sistema entre tenants.
 * Toda escritura debe filtrar explícitamente por `tenant_id`.
 */
export async function withSystem<T>(
  adminDb: Db,
  fn: (tx: Tx) => Promise<T>,
  options: TxOptions = {},
): Promise<T> {
  return adminDb.transaction(fn, options.readOnly ? { accessMode: 'read only' } : undefined)
}

/** Variante enlazada a los dos pools: `const data = createDataAccess({ app, admin })`. */
export function createDataAccess(dbs: { app: Db; admin: Db }) {
  return {
    withTenant: <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>, options?: TxOptions) =>
      withTenant(dbs.app, ctx, fn, options),
    withSystem: <T>(fn: (tx: Tx) => Promise<T>, options?: TxOptions) =>
      withSystem(dbs.admin, fn, options),
  }
}

export type DataAccess = ReturnType<typeof createDataAccess>
