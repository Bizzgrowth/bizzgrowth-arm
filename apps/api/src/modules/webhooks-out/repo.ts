import { and, count, desc, eq, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { webhookDeliveries, webhookEndpoints } from '../../db/schema'

/* Endpoints y entregas del tenant (RLS: solo admin). Sin reglas de negocio ni HTTP. */

export type EndpointRow = typeof webhookEndpoints.$inferSelect
export type EndpointInsert = typeof webhookEndpoints.$inferInsert
export type DeliveryRow = typeof webhookDeliveries.$inferSelect

export function listEndpoints(tx: Tx): Promise<EndpointRow[]> {
  return tx
    .select()
    .from(webhookEndpoints)
    .orderBy(desc(webhookEndpoints.createdAt), desc(webhookEndpoints.id))
}

export async function countEndpoints(tx: Tx): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(webhookEndpoints)
  return row?.n ?? 0
}

export async function findEndpoint(tx: Tx, id: string): Promise<EndpointRow | null> {
  const [row] = await tx.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)).limit(1)
  return row ?? null
}

export async function insertEndpoint(tx: Tx, values: EndpointInsert): Promise<EndpointRow> {
  const [row] = await tx.insert(webhookEndpoints).values(values).returning()
  if (!row) throw new Error('No se pudo crear el endpoint')
  return row
}

export async function updateEndpoint(
  tx: Tx,
  id: string,
  patch: Partial<EndpointInsert>,
): Promise<EndpointRow | null> {
  const [row] = await tx
    .update(webhookEndpoints)
    .set(patch)
    .where(eq(webhookEndpoints.id, id))
    .returning()
  return row ?? null
}

export async function removeEndpoint(tx: Tx, id: string): Promise<EndpointRow | null> {
  const [row] = await tx.delete(webhookEndpoints).where(eq(webhookEndpoints.id, id)).returning()
  return row ?? null
}

export async function listDeliveries(
  tx: Tx,
  endpointId: string,
  q: { page: number; pageSize: number; status?: string },
): Promise<{ rows: DeliveryRow[]; total: number }> {
  const conds: SQL[] = [eq(webhookDeliveries.endpointId, endpointId)]
  if (q.status) conds.push(eq(webhookDeliveries.status, q.status))
  const where = and(...conds)
  const [rows, [total]] = await Promise.all([
    tx
      .select()
      .from(webhookDeliveries)
      .where(where)
      .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(webhookDeliveries).where(where),
  ])
  return { rows, total: total?.n ?? 0 }
}

export async function findDelivery(
  tx: Tx,
  endpointId: string,
  id: string,
): Promise<DeliveryRow | null> {
  const [row] = await tx
    .select()
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.endpointId, endpointId)))
    .limit(1)
  return row ?? null
}
