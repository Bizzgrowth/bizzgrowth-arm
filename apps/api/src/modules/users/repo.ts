import type { UserListQuery } from '@inmobiliaria/contracts'
import { and, asc, count, eq, ilike, inArray, ne, or, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { account, users } from '../../db/schema'
import { escapeLike } from '../properties/repo'

/*
 * Repositorio de usuarios del tenant. Lecturas/escrituras de `public.users` con `withTenant`
 * (RLS). Lo que toca el esquema `auth` (Better Auth) va con `withSystem` y SIEMPRE con un id
 * ya verificado como del tenant.
 */

export type UserRow = typeof users.$inferSelect

export async function list(tx: Tx, q: UserListQuery) {
  const conds: SQL[] = []
  if (q.role) conds.push(eq(users.role, q.role))
  if (q.isActive !== undefined) conds.push(eq(users.isActive, q.isActive))
  if (q.search) {
    const p = `%${escapeLike(q.search)}%`
    const s = or(ilike(users.fullName, p), ilike(users.email, p))
    if (s) conds.push(s)
  }
  const where = and(...conds)
  const [rows, totals] = await Promise.all([
    tx
      .select()
      .from(users)
      .where(where)
      .orderBy(asc(users.fullName), asc(users.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(users).where(where),
  ])
  return { rows, total: totals[0]?.n ?? 0 }
}

export async function findById(tx: Tx, id: string): Promise<UserRow | null> {
  const [row] = await tx.select().from(users).where(eq(users.id, id)).limit(1)
  return row ?? null
}

/** Usuarios que ocupan cupo del plan (activos, incluidos los invitados pendientes). */
export async function countSeats(tx: Tx): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(users).where(eq(users.isActive, true))
  return row?.n ?? 0
}

/** Admins activos distintos de `exceptId`. */
export async function countOtherActiveAdmins(tx: Tx, exceptId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.isActive, true), ne(users.id, exceptId)))
  return row?.n ?? 0
}

export async function update(tx: Tx, id: string, values: Partial<typeof users.$inferInsert>) {
  const [row] = await tx.update(users).set(values).where(eq(users.id, id)).returning()
  return row ?? null
}

/** (Sistema) ids con contraseña definida (cuenta `credential` con hash). */
export async function idsWithPassword(sysTx: Tx, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await sysTx
    .select({ userId: account.userId, password: account.password })
    .from(account)
    .where(and(inArray(account.userId, ids), eq(account.providerId, 'credential')))
  return new Set(rows.filter((r) => Boolean(r.password)).map((r) => r.userId))
}
