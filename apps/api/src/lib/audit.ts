import { isIP } from 'node:net'
import type { Tx } from '../db/client'
import { auditLog } from '../db/schema'
import type { Scope } from './scope'

/**
 * Bitácora de auditoría de mutaciones (`audit_log`, solo inserción). Se escribe DENTRO de la
 * transacción del cambio: si el cambio se revierte, la entrada también.
 *   await audit(tx, scope, { action: 'property.updated', entity: 'property', entityId: id, diff })
 * `diff` = qué cambió (claves y valores no sensibles). NUNCA secretos, contraseñas ni tokens.
 * Convención de `action`: `<entidad>.<verbo en pasado>` (property.created, user.invited…).
 */
export interface AuditEntry {
  action: string
  entity: string
  entityId?: string | null
  diff?: Record<string, unknown> | null
}

const SENSITIVE = /pass|secret|token|key|credential|authorization|cookie/i

/** Elimina claves sensibles (defensa en profundidad). */
export function sanitizeDiff(diff: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(diff)) {
    out[k] = SENSITIVE.test(k) ? '[omitido]' : v
  }
  return out
}

/**
 * Auditoría de una acción de usuario (rol app_user, RLS: escriben admin/agent). Con API key:
 * `actor_type = 'api_key'`, el actor es quien creó la clave y el diff lleva `viaApiKey`.
 */
export async function audit(tx: Tx, scope: Scope, entry: AuditEntry): Promise<void> {
  const auth = scope.auth
  const diff = entry.diff ? sanitizeDiff(entry.diff) : null
  // desde el copiloto de WhatsApp: «desde WhatsApp por <persona>» (sin sesión).
  if (auth.copilot) {
    const c = auth.copilot
    await tx.insert(auditLog).values({
      tenantId: auth.tenant.id,
      actorUserId: c.userId,
      actorType: c.userId ? 'user' : 'system',
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      diff: {
        ...(diff ?? {}),
        via: 'whatsapp_copilot',
        viaWhatsapp: `desde WhatsApp por ${c.name} (${c.sender})`,
        copilotMemberId: c.memberId,
      },
      ip: null,
    })
    return
  }
  await tx.insert(auditLog).values({
    tenantId: auth.tenant.id,
    actorUserId: auth.userId,
    actorType: auth.apiKey ? 'api_key' : 'user',
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    diff: auth.apiKey
      ? { ...(diff ?? {}), viaApiKey: { id: auth.apiKey.id, name: auth.apiKey.name } }
      : diff,
    ip: isIP(scope.clientIp) ? scope.clientIp : null,
  })
}

/** Auditoría desde el pool de sistema (registro, jobs, webhooks). */
export async function auditSystem(
  tx: Tx,
  entry: AuditEntry & {
    tenantId: string | null
    actorUserId?: string | null
    actorType?: 'user' | 'system' | 'api_key' | 'platform'
    ip?: string | null
  },
): Promise<void> {
  await tx.insert(auditLog).values({
    tenantId: entry.tenantId,
    actorUserId: entry.actorUserId ?? null,
    actorType: entry.actorType ?? 'system',
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    diff: entry.diff ? sanitizeDiff(entry.diff) : null,
    ip: entry.ip && isIP(entry.ip) ? entry.ip : null,
  })
}

/** Diferencia superficial entre el antes y el después (solo claves cambiadas). */
export function shallowDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: string[] = Object.keys(after),
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {}
  for (const k of keys) {
    const a = before[k]
    const b = after[k]
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { from: a, to: b }
  }
  return out
}
