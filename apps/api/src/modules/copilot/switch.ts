import type { CopilotMember, CopilotSwitch } from '@inmobiliaria/contracts'
import { and, eq, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { copilotActions, copilotMembers, copilotPairingCodes, tenants } from '../../db/schema'
import { audit, auditSystem } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { hint, toMember } from './members'

/*
 * ENCENDIDO / APAGADO del copiloto con efecto INMEDIATO (sin caché: el pipeline vuelve a
 * leer la base en cada mensaje y al confirmar un SÍ bloquea las filas, proposals.ts):
 *   - interruptor GENERAL de la inmobiliaria (`tenants.copilot_enabled`): apagado = se ignora todo;
 *   - por persona: `status` autorizada (encendida) / excluida (apagada), en members.ts;
 *   - «Desconectar WhatsApp»: borra el LID y el celular APRENDIDO (el que escribió el admin se
 *     conserva); para volver a usarlo hace falta un código nuevo.
 * Apagar o desconectar cancela las propuestas pendientes e invalida los códigos vigentes en la
 * MISMA transacción. Volver a encender no revive nada. Todo auditado; RLS de la sesión (admin).
 */

/** Cancela las propuestas pendientes e invalida los códigos vigentes (de la persona o de todas). */
export async function cutOff(tx: Tx, tenantId: string, memberId: string | null, now: Date) {
  const byMember = (col: typeof copilotActions.memberId | typeof copilotPairingCodes.memberId) =>
    memberId ? [eq(col, memberId)] : []
  const actions: SQL[] = [
    eq(copilotActions.tenantId, tenantId),
    eq(copilotActions.status, 'pending'),
    ...byMember(copilotActions.memberId),
  ]
  const cancelled = await tx
    .update(copilotActions)
    .set({ status: 'cancelled', result: 'copiloto apagado', resolvedAt: now })
    .where(and(...actions))
    .returning({ id: copilotActions.id })
  const revoked = await tx
    .update(copilotPairingCodes)
    .set({ status: 'revoked' })
    .where(
      and(
        eq(copilotPairingCodes.tenantId, tenantId),
        eq(copilotPairingCodes.status, 'pending'),
        ...byMember(copilotPairingCodes.memberId),
      ),
    )
    .returning({ id: copilotPairingCodes.id })
  return { cancelled: cancelled.length, revoked: revoked.length }
}

export async function getCopilotSwitch(scope: Scope): Promise<CopilotSwitch> {
  return scope.db.read(async (tx) => {
    const [t] = await tx
      .select({ enabled: tenants.copilotEnabled })
      .from(tenants)
      .where(eq(tenants.id, scope.auth.tenant.id))
    return { enabled: t?.enabled ?? false }
  })
}

export async function setCopilotSwitch(
  scope: Scope,
  enabled: boolean,
  now: Date,
): Promise<CopilotSwitch> {
  const tenantId = scope.auth.tenant.id
  return scope.db.run(async (tx) => {
    const [before] = await tx
      .select({ enabled: tenants.copilotEnabled })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
    if (!before) throw errors.notFound('Inmobiliaria')
    if (before.enabled === enabled) return { enabled }
    await tx.update(tenants).set({ copilotEnabled: enabled }).where(eq(tenants.id, tenantId))
    const cut = enabled ? null : await cutOff(tx, tenantId, null, now)
    await audit(tx, scope, {
      action: enabled ? 'copilot.enabled' : 'copilot.disabled',
      entity: 'tenant',
      entityId: tenantId,
      diff: { enabled: { from: before.enabled, to: enabled }, ...(cut ?? {}) },
    })
    return { enabled }
  })
}

/** «Desconectar WhatsApp»: la persona vuelve a «Falta conectar» (necesita un código nuevo). */
export async function disconnectMember(
  scope: Scope,
  id: string,
  now: Date,
): Promise<CopilotMember> {
  return scope.db.run(async (tx) => {
    const [before] = await tx.select().from(copilotMembers).where(eq(copilotMembers.id, id))
    if (!before) throw errors.notFound('Persona')
    const dropPhone = before.phoneLearned
    const [row] = await tx
      .update(copilotMembers)
      .set({
        lid: null,
        ...(dropPhone ? { phone: null, phoneLearned: false } : {}),
        lastSeenAt: null,
        updatedBy: scope.auth.userId,
      })
      .where(eq(copilotMembers.id, id))
      .returning()
    if (!row) throw errors.notFound('Persona')
    const cut = await cutOff(tx, scope.auth.tenant.id, id, now)
    await audit(tx, scope, {
      action: 'copilot_member.disconnected',
      entity: 'copilot_member',
      entityId: id,
      // Sin el LID: solo qué se borró.
      diff: {
        name: before.name,
        lid: before.lid ? 'borrado' : null,
        phone: dropPhone ? hint(before.phone) : null,
        ...cut,
      },
    })
    return toMember(row)
  })
}

/**
 * (auditoría M1): al DESACTIVAR o BORRAR un usuario en Equipo, su persona del copiloto se
 * apaga sola (misma transacción que el cambio del usuario; antes del borrado, que suelta el vínculo)
 * y queda auditado. Volver a activar al usuario NO la enciende: lo decide el admin.
 */
export async function turnOffForUser(
  tx: Tx,
  scope: Pick<Scope, 'auth'>,
  userId: string,
  reason: string,
) {
  const a = {
    tenantId: scope.auth.tenant.id,
    userId,
    actorUserId: scope.auth.userId || null,
    reason,
  }
  const rows = await tx
    .update(copilotMembers)
    .set({ status: 'excluded' })
    .where(
      and(
        eq(copilotMembers.tenantId, a.tenantId),
        eq(copilotMembers.userId, a.userId),
        eq(copilotMembers.status, 'authorized'),
      ),
    )
    .returning({ id: copilotMembers.id, name: copilotMembers.name })
  for (const r of rows) {
    const cut = await cutOff(tx, a.tenantId, r.id, new Date())
    await auditSystem(tx, {
      tenantId: a.tenantId,
      actorUserId: a.actorUserId,
      actorType: a.actorUserId ? 'user' : 'system',
      action: 'copilot_member.updated',
      entity: 'copilot_member',
      entityId: r.id,
      diff: { name: r.name, status: { from: 'authorized', to: 'excluded' }, why: a.reason, ...cut },
    })
  }
  return rows.length
}
