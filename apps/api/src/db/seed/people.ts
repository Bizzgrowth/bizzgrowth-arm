import type { UserRole } from '@inmobiliaria/contracts'
import {
  account,
  advisorAvailability,
  advisorBlocks,
  ownerAvailability,
  owners,
  user,
  users,
} from '../schema'
import type { SeedCtx } from './context'

/** Usuarios (Better Auth + perfil), propietarios y su disponibilidad. */
export async function seedPeople(ctx: SeedCtx, hashes: Record<UserRole, string>) {
  const { tx, t, id, tenantId } = ctx
  // --- Usuarios (Better Auth + perfil) ---
  const userIds = {} as Record<UserRole, string>
  for (const u of t.users) {
    const uid = id(`user:${u.key}`)
    userIds[u.role] = uid
    await tx
      .insert(user)
      .values({ id: uid, name: u.fullName, email: u.email, emailVerified: true })
      .onConflictDoNothing()
    await tx
      .insert(account)
      .values({
        id: id(`account:${u.key}`),
        userId: uid,
        accountId: uid,
        providerId: 'credential',
        password: hashes[u.role],
      })
      .onConflictDoNothing()
    await tx
      .insert(users)
      .values({
        id: uid,
        tenantId,
        email: u.email,
        fullName: u.fullName,
        phone: u.phone,
        role: u.role,
      })
      .onConflictDoNothing()
  }
  const agentId = userIds.agent
  const adminId = userIds.admin

  // --- Agenda del asesor: lunes a viernes 8–17 h y un bloqueo (reunión) en 30 días ---
  for (const day of [1, 2, 3, 4, 5]) {
    await tx
      .insert(advisorAvailability)
      .values({
        id: id(`advisor:agent:slot:${day}`),
        tenantId,
        userId: agentId,
        dayOfWeek: day,
        startTime: '08:00',
        endTime: '17:00',
      })
      .onConflictDoNothing()
  }
  const blockStart = new Date(ctx.base + 30 * 86_400_000)
  blockStart.setUTCHours(13, 0, 0, 0)
  await tx
    .insert(advisorBlocks)
    .values({
      id: id('advisor:agent:block'),
      tenantId,
      userId: agentId,
      startsAt: blockStart,
      endsAt: new Date(blockStart.getTime() + 2 * 3_600_000),
      note: 'Reunión de equipo',
      createdBy: adminId,
    })
    .onConflictDoNothing()

  // --- Propietarios y disponibilidad ---
  const ownerIds: string[] = []
  for (const o of t.owners) {
    const oid = id(`owner:${o.key}`)
    ownerIds.push(oid)
    await tx
      .insert(owners)
      .values({
        id: oid,
        tenantId,
        name: o.name,
        phone: o.phone,
        email: o.email,
        contactPhones: o.extraPhones,
        requiresVisitApproval: o.requiresVisitApproval,
        availabilityNotes: 'Prefiere visitas en la mañana.',
      })
      .onConflictDoNothing()
    const slots: [number, string, string][] = [
      [1, '09:00', '12:00'],
      [2, '14:00', '17:00'],
      [3, '09:00', '12:00'],
      [5, '09:00', '12:00'],
      [6, '09:00', '12:00'],
    ]
    for (const [day, start, end] of slots) {
      await tx
        .insert(ownerAvailability)
        .values({
          id: id(`owner:${o.key}:slot:${day}:${start}`),
          ownerId: oid,
          tenantId,
          dayOfWeek: day,
          startTime: start,
          endTime: end,
        })
        .onConflictDoNothing()
    }
  }
  return { agentId, adminId, ownerIds, userIds }
}
