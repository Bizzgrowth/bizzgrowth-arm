import { randomBytes } from 'node:crypto'
import {
  API_KEY_PREFIX,
  API_KEY_SCOPES,
  type ApiKey,
  type ApiKeyCreated,
  type ApiKeyCreateInput,
  type ApiKeyUpdateInput,
  type Deleted,
} from '@inmobiliaria/contracts'
import { hashApiKey } from '../../lib/api-key-auth'
import { audit, shallowDiff } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import * as repo from './repo'

/*
 * Claves API M2M (`/v1/api-keys`, admin). Formato `imb_` + 64 hex (32 bytes aleatorios).
 * Se guarda SOLO el SHA-256 hex de la clave completa y los 8 hex siguientes a `imb_` como
 * prefijo visible. La clave en claro se devuelve UNA vez (respuesta del POST).
 * En auditoría el prefijo va como `prefix` (las claves con "key" se enmascaran).
 */

type Scope_ = (typeof API_KEY_SCOPES)[number]
const isScope = (v: string): v is Scope_ => (API_KEY_SCOPES as readonly string[]).includes(v)

export function generateApiKey(): { key: string; hash: string; prefix: string } {
  const secret = randomBytes(32).toString('hex')
  const key = `${API_KEY_PREFIX}${secret}`
  return { key, hash: hashApiKey(key), prefix: secret.slice(0, 8) }
}

const toApiKey = (r: repo.ApiKeyRow): ApiKey => ({
  id: r.id,
  name: r.name,
  label: r.label,
  keyPrefix: r.keyPrefix,
  scopes: r.scopes.filter(isScope),
  isActive: r.isActive,
  rateLimitPerMinute: r.rateLimitPerMinute,
  lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  expiresAt: r.expiresAt?.toISOString() ?? null,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
})

export async function listApiKeys(scope: Scope): Promise<{ items: ApiKey[] }> {
  const rows = await scope.db.read((tx) => repo.list(tx))
  return { items: rows.map(toApiKey) }
}

export async function createApiKey(scope: Scope, input: ApiKeyCreateInput): Promise<ApiKeyCreated> {
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null
  assertFuture(expiresAt)
  const { key, hash, prefix } = generateApiKey()
  return scope.db.run(async (tx) => {
    const row = await repo.insert(tx, {
      tenantId: scope.auth.tenant.id,
      name: input.name,
      label: input.label ?? null,
      keyHash: hash,
      keyPrefix: prefix,
      scopes: [...new Set(input.scopes)],
      rateLimitPerMinute: input.rateLimitPerMinute,
      expiresAt,
      createdBy: scope.auth.userId,
    })
    await audit(tx, scope, {
      action: 'api_key.created',
      entity: 'api_key',
      entityId: row.id,
      diff: { name: row.name, prefix, scopes: row.scopes, expiresAt: input.expiresAt ?? null },
    })
    return { ...toApiKey(row), key }
  })
}

function assertFuture(expiresAt: Date | null) {
  if (expiresAt && expiresAt.getTime() <= Date.now()) {
    throw errors.validation('La fecha de vencimiento debe ser futura', [
      { path: ['expiresAt'], message: 'Debe ser una fecha futura' },
    ])
  }
}

/** Cambia nombre, etiqueta, scopes, límite o vencimiento (no el secreto). */
export async function updateApiKey(
  scope: Scope,
  id: string,
  input: ApiKeyUpdateInput,
): Promise<ApiKey> {
  const expiresAt =
    input.expiresAt === undefined ? undefined : input.expiresAt ? new Date(input.expiresAt) : null
  if (expiresAt) assertFuture(expiresAt)
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id)
    if (!before) throw errors.notFound('API key')
    if (!before.isActive) throw errors.invalidState('La API key está revocada')
    const patch = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.label !== undefined ? { label: input.label ?? null } : {}),
      ...(input.scopes !== undefined ? { scopes: [...new Set(input.scopes)] } : {}),
      ...(input.rateLimitPerMinute !== undefined
        ? { rateLimitPerMinute: input.rateLimitPerMinute }
        : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    }
    const row = await repo.update(tx, id, patch)
    if (!row) throw errors.notFound('API key')
    await audit(tx, scope, {
      action: 'api_key.updated',
      entity: 'api_key',
      entityId: id,
      diff: shallowDiff({ ...toApiKey(before) }, { ...toApiKey(row) }, [
        'name',
        'label',
        'scopes',
        'rateLimitPerMinute',
        'expiresAt',
      ]),
    })
    return toApiKey(row)
  })
}

/**
 * Rotación: nuevo secreto en la MISMA clave (id, nombre, scopes y límites se conservan);
 * el secreto anterior deja de funcionar de inmediato. El nuevo se devuelve UNA vez.
 */
export async function rotateApiKey(scope: Scope, id: string): Promise<ApiKeyCreated> {
  const { key, hash, prefix } = generateApiKey()
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id)
    if (!before) throw errors.notFound('API key')
    if (!before.isActive) throw errors.invalidState('No se puede rotar una API key revocada')
    if (before.expiresAt && before.expiresAt.getTime() <= Date.now()) {
      throw errors.invalidState('La API key está vencida: crea una nueva')
    }
    const row = await repo.update(tx, id, { keyHash: hash, keyPrefix: prefix, lastUsedAt: null })
    if (!row) throw errors.notFound('API key')
    await audit(tx, scope, {
      action: 'api_key.rotated',
      entity: 'api_key',
      entityId: id,
      diff: { name: row.name, previousPrefix: before.keyPrefix, prefix },
    })
    return { ...toApiKey(row), key }
  })
}

export async function revokeApiKey(scope: Scope, id: string): Promise<ApiKey> {
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id)
    if (!before) throw errors.notFound('API key')
    if (!before.isActive) return toApiKey(before)
    const row = await repo.deactivate(tx, id)
    if (!row) throw errors.notFound('API key')
    await audit(tx, scope, {
      action: 'api_key.revoked',
      entity: 'api_key',
      entityId: id,
      diff: { name: row.name, prefix: row.keyPrefix },
    })
    return toApiKey(row)
  })
}

export async function deleteApiKey(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const row = await repo.remove(tx, id)
    if (!row) throw errors.notFound('API key')
    await audit(tx, scope, {
      action: 'api_key.deleted',
      entity: 'api_key',
      entityId: id,
      diff: { name: row.name, prefix: row.keyPrefix },
    })
    return { id, deleted: true as const }
  })
}
