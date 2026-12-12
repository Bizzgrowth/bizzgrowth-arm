import type { TenantSettings } from '@inmobiliaria/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { users } from '../../db/schema'

/** Usuario a notificar: el indicado (si activo y con teléfono) → `notify_phone` → primer admin. */
export interface StaffRecipient {
  userId: string | null
  name: string
  phone: string | null
  email: string | null
  type: 'agent' | 'admin'
}

export async function staffRecipient(
  tx: Tx,
  tenantId: string,
  preferredUserId: string | null | undefined,
  settings?: TenantSettings,
): Promise<StaffRecipient | null> {
  if (preferredUserId) {
    const [u] = await tx
      .select()
      .from(users)
      .where(
        and(eq(users.id, preferredUserId), eq(users.tenantId, tenantId), eq(users.isActive, true)),
      )
    if (u)
      return {
        userId: u.id,
        name: u.fullName,
        phone: u.phone,
        email: u.email,
        type: u.role === 'admin' ? 'admin' : 'agent',
      }
  }
  const [admin] = await tx
    .select()
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        inArray(users.role, ['admin', 'agent']),
      ),
    )
    .orderBy(sql`case when ${users.role} = 'admin' then 0 else 1 end`, users.createdAt)
    .limit(1)
  const notifyPhone = settings?.notifications.notify_phone ?? null
  if (!admin && !notifyPhone) return null
  return {
    userId: admin?.id ?? null,
    name: admin?.fullName ?? 'Equipo',
    phone: notifyPhone ?? admin?.phone ?? null,
    email: admin?.email ?? null,
    type: 'admin',
  }
}
