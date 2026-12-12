import { createHash } from 'node:crypto'
import { API_KEY_RE, type TenantPlan, type UserRole } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../context'
import { apiKeys, tenants, users } from '../db/schema'

/*
 * Autenticación por API key del tenant (`Authorization: Bearer imb_…`) en `/v1/*`
 * (middleware/auth.ts). El bot-gateway NO las acepta (SEC-05: solo la clave de servicio).
 *  - Solo se compara el SHA-256 de la clave (índice único `idx_api_keys_key_hash`).
 *  - Activa y no vencida.
 *  - La clave actúa en nombre de quien la creó: ese usuario debe existir, estar activo, ser del
 *    mismo tenant y seguir siendo admin (si se desactiva, se elimina o deja de ser admin, la
 *    clave deja de servir; SEC-21).
 *  - `last_used_at` se actualiza como mucho una vez por minuto (sin bloquear la petición).
 */

export type ApiKeyRow = typeof apiKeys.$inferSelect

export const hashApiKey = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex')

/** Token Bearer de la cabecera Authorization ('' si no hay). */
export function bearerToken(header: string | undefined | null): string {
  if (!header) return ''
  const m = /^Bearer\s+(.+)$/i.exec(header.trim())
  return m?.[1]?.trim() ?? ''
}

export const looksLikeApiKey = (token: string) => token.startsWith('imb_')

/** Clave activa y vigente con ese secreto, o null. */
export async function findActiveApiKey(
  deps: Pick<AppDeps, 'data'>,
  token: string,
  now = new Date(),
): Promise<ApiKeyRow | null> {
  if (!API_KEY_RE.test(token)) return null
  const [key] = await deps.data.withSystem((tx) =>
    tx
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.keyHash, hashApiKey(token)), eq(apiKeys.isActive, true)))
      .limit(1),
  )
  if (!key) return null
  if (key.expiresAt && key.expiresAt.getTime() <= now.getTime()) return null
  return key
}

const TOUCH_EVERY_MS = 60_000

/** Marca el último uso (como mucho cada minuto). Nunca lanza ni bloquea la respuesta. */
export function touchApiKey(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  key: ApiKeyRow,
  now = new Date(),
) {
  if (key.lastUsedAt && now.getTime() - key.lastUsedAt.getTime() < TOUCH_EVERY_MS) return
  deps.data
    .withSystem((tx) => tx.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, key.id)))
    .catch((err) =>
      deps.logger.warn({ err, apiKeyId: key.id }, 'no se pudo marcar el uso de la API key'),
    )
}

/** ¿La clave permite escrituras? (`write` o `*`). */
export const apiKeyCanWrite = (key: Pick<ApiKeyRow, 'scopes'>) =>
  key.scopes.includes('write') || key.scopes.includes('*')

/** Rol efectivo de una clave en `/v1` (RLS + matriz de permisos): nunca admin. */
export const apiKeyRole = (key: Pick<ApiKeyRow, 'scopes'>): UserRole =>
  apiKeyCanWrite(key) ? 'agent' : 'read_only'

export interface ApiKeyPrincipal {
  key: ApiKeyRow
  user: { id: string; email: string; fullName: string }
  tenant: { id: string; name: string; slug: string; logoUrl: string | null; plan: TenantPlan }
}

/** Creador activo del mismo tenant + datos del tenant, o null si la clave quedó huérfana. */
export async function loadApiKeyPrincipal(
  deps: Pick<AppDeps, 'data'>,
  key: ApiKeyRow,
): Promise<ApiKeyPrincipal | null> {
  if (!key.createdBy) return null
  const createdBy = key.createdBy
  const [row] = await deps.data.withSystem((tx) =>
    tx
      .select({
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        isActive: users.isActive,
        role: users.role,
        tenantId: tenants.id,
        tenantName: tenants.name,
        slug: tenants.slug,
        logoUrl: tenants.logoUrl,
        plan: tenants.plan,
      })
      .from(users)
      .innerJoin(tenants, eq(tenants.id, users.tenantId))
      .where(and(eq(users.id, createdBy), eq(users.tenantId, key.tenantId)))
      .limit(1),
  )
  // SEC-21: solo un admin crea claves (`api_keys:manage`); si a su creador le quitan el rol de
  // admin, la clave deja de servir (igual que si lo desactivan). Vuelve a valer si lo es de nuevo.
  if (!row?.isActive || row.role !== 'admin') return null
  return {
    key,
    user: { id: row.userId, email: row.email, fullName: row.fullName },
    tenant: {
      id: row.tenantId,
      name: row.tenantName,
      slug: row.slug,
      logoUrl: row.logoUrl,
      plan: row.plan as TenantPlan,
    },
  }
}
