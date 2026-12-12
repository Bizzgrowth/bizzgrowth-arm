import type {
  AdvisorAvailability,
  AdvisorAvailabilityInput,
  AdvisorBlock,
  AdvisorBlockInput,
} from '@inmobiliaria/contracts'
import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { advisorAvailability, advisorBlocks, users } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'

/*
 * Agenda de cada asesor (ASISTENTE-CONFIGURABLE.md §7.1): franjas semanales (sin franjas =
 * horario del equipo) y bloqueos (vacaciones, reuniones). El admin gestiona la de cualquiera
 * (`/v1/team/:id/...`, `team:manage`); cada asesor la suya (`/v1/profile/availability`). Solo
 * administradores y asesores activos tienen agenda: cualquier otro id es "inexistente" (404).
 * La RLS de 0326 aplica lo mismo en la base (admin o el propio usuario).
 */

const NOT_FOUND = 'Asesor'

async function assertAdvisor(tx: Tx, userId: string) {
  const [u] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), inArray(users.role, ['admin', 'agent'])))
  if (!u) throw errors.notFound(NOT_FOUND)
}

const hhmm = (t: string) => t.slice(0, 5)

async function load(tx: Tx, userId: string, now: Date): Promise<AdvisorAvailability> {
  const slots = await tx
    .select()
    .from(advisorAvailability)
    .where(eq(advisorAvailability.userId, userId))
    .orderBy(asc(advisorAvailability.dayOfWeek), asc(advisorAvailability.startTime))
  const blocks = await tx
    .select()
    .from(advisorBlocks)
    .where(and(eq(advisorBlocks.userId, userId), gt(advisorBlocks.endsAt, now)))
    .orderBy(asc(advisorBlocks.startsAt))
  return {
    userId,
    slots: slots.map((s) => ({
      id: s.id,
      dayOfWeek: s.dayOfWeek,
      startTime: hhmm(s.startTime),
      endTime: hhmm(s.endTime),
      isActive: s.isActive,
    })),
    usesTeamHours: !slots.some((s) => s.isActive),
    blocks: blocks.map(toBlock),
  }
}

function toBlock(b: typeof advisorBlocks.$inferSelect): AdvisorBlock {
  return {
    id: b.id,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    note: b.note,
  }
}

export function getAvailability(scope: Scope, userId: string): Promise<AdvisorAvailability> {
  return scope.db.read(async (tx) => {
    await assertAdvisor(tx, userId)
    return load(tx, userId, new Date())
  })
}

/** La agenda PROPIA (perfil). Solo lectura no agenda visitas: la ve vacía (no la puede editar). */
export function getOwnAvailability(scope: Scope): Promise<AdvisorAvailability> {
  const id = scope.auth.userId
  if (!id) throw errors.notFound(NOT_FOUND)
  return scope.db.read((tx) => load(tx, id, new Date()))
}

/** Reemplazo ATÓMICO de las franjas (bloquea al usuario: dos PUT simultáneos se serializan). */
export function replaceAvailability(
  scope: Scope,
  userId: string,
  input: AdvisorAvailabilityInput,
): Promise<AdvisorAvailability> {
  return scope.db.run(async (tx) => {
    await assertAdvisor(tx, userId)
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
    const before = await tx
      .select({ id: advisorAvailability.id })
      .from(advisorAvailability)
      .where(eq(advisorAvailability.userId, userId))
    await tx.delete(advisorAvailability).where(eq(advisorAvailability.userId, userId))
    if (input.slots.length > 0) {
      await tx.insert(advisorAvailability).values(
        input.slots.map((s) => ({
          tenantId: scope.auth.tenant.id,
          userId,
          dayOfWeek: s.dayOfWeek,
          startTime: s.startTime,
          endTime: s.endTime,
          isActive: input.active,
        })),
      )
    }
    await audit(tx, scope, {
      action: 'advisor.availability_replaced',
      entity: 'user',
      entityId: userId,
      diff: { slots: { from: before.length, to: input.slots.length }, active: input.active },
    })
    return load(tx, userId, new Date())
  })
}

export function createBlock(
  scope: Scope,
  userId: string,
  input: AdvisorBlockInput,
): Promise<AdvisorBlock> {
  return scope.db.run(async (tx) => {
    await assertAdvisor(tx, userId)
    const [row] = await tx
      .insert(advisorBlocks)
      .values({
        tenantId: scope.auth.tenant.id,
        userId,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        note: input.note ?? null,
        createdBy: scope.auth.userId,
      })
      .returning()
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'advisor.block_created',
      entity: 'user',
      entityId: userId,
      diff: { startsAt: input.startsAt, endsAt: input.endsAt },
    })
    return toBlock(row)
  })
}

export function deleteBlock(
  scope: Scope,
  userId: string,
  blockId: string,
): Promise<{ id: string; deleted: true }> {
  return scope.db.run(async (tx) => {
    const [row] = await tx
      .delete(advisorBlocks)
      .where(and(eq(advisorBlocks.id, blockId), eq(advisorBlocks.userId, userId)))
      .returning({ id: advisorBlocks.id })
    if (!row) throw errors.notFound('Bloqueo')
    await audit(tx, scope, {
      action: 'advisor.block_deleted',
      entity: 'user',
      entityId: userId,
      diff: { blockId },
    })
    return { id: row.id, deleted: true }
  })
}

/** La agenda PROPIA (perfil): solo si quien pregunta es admin o asesor (no solo lectura). */
export function ownUserId(scope: Scope): string {
  const id = scope.auth.userId
  if (!id || !['admin', 'agent'].includes(scope.auth.role)) throw errors.notFound(NOT_FOUND)
  return id
}
