import type { AvailabilitySlot, OwnerListQuery } from '@inmobiliaria/contracts'
import { and, asc, count, desc, eq, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { matchesSearch, searchColumn } from '../../db/ops/text-search'
import { ownerAvailability, owners, properties } from '../../db/schema'

/*
 * Repositorio de propietarios y su disponibilidad. Siempre con la transacción `withTenant`
 * (RLS filtra por tenant). En inserciones el servicio fija `tenantId` desde la sesión.
 */

export type OwnerRow = typeof owners.$inferSelect
export type OwnerInsert = typeof owners.$inferInsert
export type SlotRow = typeof ownerAvailability.$inferSelect

function filters(q: OwnerListQuery): SQL | undefined {
  const conds: SQL[] = []
  if (q.requiresVisitApproval !== undefined) {
    conds.push(eq(owners.requiresVisitApproval, q.requiresVisitApproval))
  }
  if (q.search) {
    // Nombre, correo y teléfono normalizados (columna generada `search_text`, al final de
    // `idx_owners_tenant_name`: el filtro se evalúa sobre el índice).
    conds.push(matchesSearch([searchColumn(owners)], q.search, { digits: true }))
  }
  return and(...conds)
}

// Referencias explícitas: dentro de un SELECT Drizzle puede omitir el nombre de la tabla.
const propertyCount = sql<number>`(select count(*)::int from public.properties p where p.owner_id = "owners"."id")`

export async function list(tx: Tx, q: OwnerListQuery) {
  const where = filters(q)
  const dir = q.order === 'asc' ? asc : desc
  const col = q.sort === 'createdAt' ? owners.createdAt : sql`lower(${owners.name})`
  const [rows, totals] = await Promise.all([
    tx
      .select({ o: owners, propertyCount })
      .from(owners)
      .where(where)
      .orderBy(dir(col), dir(owners.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(owners).where(where),
  ])
  return {
    rows: rows.map((r) => ({ ...r.o, propertyCount: r.propertyCount })),
    total: totals[0]?.n ?? 0,
  }
}

export async function findById(tx: Tx, id: string, lock = false): Promise<OwnerRow | null> {
  const q = tx.select().from(owners).where(eq(owners.id, id)).limit(1)
  const [row] = lock ? await q.for('update') : await q
  return row ?? null
}

export async function insert(tx: Tx, values: OwnerInsert): Promise<OwnerRow> {
  const [row] = await tx.insert(owners).values(values).returning()
  if (!row) throw new Error('No se pudo crear el propietario')
  return row
}

export async function update(
  tx: Tx,
  id: string,
  values: Partial<OwnerInsert>,
): Promise<OwnerRow | null> {
  const [row] = await tx.update(owners).set(values).where(eq(owners.id, id)).returning()
  return row ?? null
}

export async function remove(tx: Tx, id: string): Promise<OwnerRow | null> {
  const [row] = await tx.delete(owners).where(eq(owners.id, id)).returning()
  return row ?? null
}

export async function slots(tx: Tx, ownerId: string, onlyActive = false): Promise<SlotRow[]> {
  return tx
    .select()
    .from(ownerAvailability)
    .where(
      and(
        eq(ownerAvailability.ownerId, ownerId),
        onlyActive ? eq(ownerAvailability.isActive, true) : undefined,
      ),
    )
    .orderBy(
      asc(ownerAvailability.dayOfWeek),
      asc(ownerAvailability.startTime),
      asc(ownerAvailability.id),
    )
}

/** Reemplazo completo de las franjas (la transacción del servicio lo hace atómico). */
export async function replaceSlots(
  tx: Tx,
  tenantId: string,
  ownerId: string,
  input: AvailabilitySlot[],
): Promise<SlotRow[]> {
  await tx.delete(ownerAvailability).where(eq(ownerAvailability.ownerId, ownerId))
  if (input.length === 0) return []
  await tx.insert(ownerAvailability).values(
    input.map((s) => ({
      tenantId,
      ownerId,
      dayOfWeek: s.dayOfWeek,
      startTime: s.startTime,
      endTime: s.endTime,
      isActive: true,
    })),
  )
  return slots(tx, ownerId)
}

export async function ownerProperties(tx: Tx, ownerId: string) {
  return tx
    .select({
      id: properties.id,
      propertyCode: properties.propertyCode,
      title: properties.title,
      status: properties.status,
      operationType: properties.operationType,
      price: properties.price,
    })
    .from(properties)
    .where(eq(properties.ownerId, ownerId))
    .orderBy(desc(properties.createdAt), desc(properties.id))
}

export async function countProperties(tx: Tx, ownerId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(properties)
    .where(eq(properties.ownerId, ownerId))
  return row?.n ?? 0
}

/** Propietario de una propiedad (para agendar). `undefined` = la propiedad no existe. */
export async function ownerOfProperty(
  tx: Tx,
  propertyId: string,
): Promise<OwnerRow | null | undefined> {
  const [row] = await tx
    .select({ p: properties.id, o: owners })
    .from(properties)
    .leftJoin(owners, eq(owners.id, properties.ownerId))
    .where(eq(properties.id, propertyId))
    .limit(1)
  if (!row) return undefined
  return row.o ?? null
}
