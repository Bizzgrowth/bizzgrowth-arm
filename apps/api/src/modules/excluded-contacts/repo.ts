import type { ExcludedContactListQuery } from '@inmobiliaria/contracts'
import { and, count, desc, eq, ilike, inArray, or, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { excludedContacts } from '../../db/schema'
import { escapeLike } from '../properties/repo'

/* Contactos excluidos del bot. Transacción `withTenant` (RLS). */

export type ExcludedRow = typeof excludedContacts.$inferSelect

/**
 * `hashes`: huellas del número buscado, para encontrar un contacto cuyos datos se
 * suprimieron (solo queda la huella) escribiendo su número completo.
 */
function filters(q: ExcludedContactListQuery, hashes: string[] = []): SQL | undefined {
  if (!q.search) return undefined
  const p = `%${escapeLike(q.search)}%`
  const digits = q.search.replace(/\D/g, '')
  return or(
    ilike(excludedContacts.name, p),
    ilike(excludedContacts.reason, p),
    ilike(excludedContacts.phone, p),
    ...(digits.length >= 3 ? [ilike(excludedContacts.phone, `%${digits}%`)] : []),
    ...(hashes.length ? [inArray(excludedContacts.contactHash, hashes)] : []),
  )
}

export async function list(tx: Tx, q: ExcludedContactListQuery, hashes: string[] = []) {
  const where = and(filters(q, hashes))
  const [rows, totals] = await Promise.all([
    tx
      .select()
      .from(excludedContacts)
      .where(where)
      .orderBy(desc(excludedContacts.createdAt), desc(excludedContacts.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(excludedContacts).where(where),
  ])
  return { rows, total: totals[0]?.n ?? 0 }
}

export async function insert(
  tx: Tx,
  values: typeof excludedContacts.$inferInsert,
): Promise<ExcludedRow> {
  const [row] = await tx.insert(excludedContacts).values(values).returning()
  if (!row) throw new Error('No se pudo excluir el contacto')
  return row
}

export async function remove(tx: Tx, id: string): Promise<ExcludedRow | null> {
  const [row] = await tx.delete(excludedContacts).where(eq(excludedContacts.id, id)).returning()
  return row ?? null
}
