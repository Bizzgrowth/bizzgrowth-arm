import { desc, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { apiKeys } from '../../db/schema'

/* Claves API del tenant. RLS: solo admins leen/escriben. Nunca se guarda la clave en claro. */

export type ApiKeyRow = typeof apiKeys.$inferSelect

export async function list(tx: Tx): Promise<ApiKeyRow[]> {
  return tx.select().from(apiKeys).orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
}

export async function insert(tx: Tx, values: typeof apiKeys.$inferInsert): Promise<ApiKeyRow> {
  const [row] = await tx.insert(apiKeys).values(values).returning()
  if (!row) throw new Error('No se pudo crear la API key')
  return row
}

export async function findById(tx: Tx, id: string): Promise<ApiKeyRow | null> {
  const [row] = await tx.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1)
  return row ?? null
}

export async function update(
  tx: Tx,
  id: string,
  patch: Partial<typeof apiKeys.$inferInsert>,
): Promise<ApiKeyRow | null> {
  const [row] = await tx
    .update(apiKeys)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(apiKeys.id, id))
    .returning()
  return row ?? null
}

export async function deactivate(tx: Tx, id: string): Promise<ApiKeyRow | null> {
  const [row] = await tx
    .update(apiKeys)
    .set({ isActive: false })
    .where(eq(apiKeys.id, id))
    .returning()
  return row ?? null
}

export async function remove(tx: Tx, id: string): Promise<ApiKeyRow | null> {
  const [row] = await tx.delete(apiKeys).where(eq(apiKeys.id, id)).returning()
  return row ?? null
}
