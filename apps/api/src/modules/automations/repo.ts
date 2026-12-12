import type { AutomationType } from '@inmobiliaria/contracts'
import { asc, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { tenantAutomations } from '../../db/schema'

/* Automatizaciones por tenant. RLS: todos leen; solo admins escriben. */

export type AutomationRow = typeof tenantAutomations.$inferSelect

export async function list(tx: Tx): Promise<AutomationRow[]> {
  return tx.select().from(tenantAutomations).orderBy(asc(tenantAutomations.type))
}

export async function findByType(
  tx: Tx,
  type: AutomationType,
  lock = false,
): Promise<AutomationRow | null> {
  const q = tx.select().from(tenantAutomations).where(eq(tenantAutomations.type, type)).limit(1)
  const [row] = lock ? await q.for('update') : await q
  return row ?? null
}

/**
 * (Sistema) Crea las automatizaciones faltantes del tenant con sus valores por defecto.
 * Se usa con `withSystem` para que cualquier rol vea siempre las 6 (filtro explícito de tenant).
 */
export async function insertMissing(
  sysTx: Tx,
  tenantId: string,
  rows: { type: AutomationType; enabled: boolean; config: Record<string, unknown> }[],
): Promise<void> {
  if (rows.length === 0) return
  await sysTx
    .insert(tenantAutomations)
    .values(rows.map((r) => ({ tenantId, ...r })))
    .onConflictDoNothing({ target: [tenantAutomations.tenantId, tenantAutomations.type] })
}

export async function upsert(
  tx: Tx,
  tenantId: string,
  type: AutomationType,
  values: { enabled: boolean; config: Record<string, unknown> },
): Promise<AutomationRow> {
  const [row] = await tx
    .insert(tenantAutomations)
    .values({ tenantId, type, ...values })
    .onConflictDoUpdate({
      target: [tenantAutomations.tenantId, tenantAutomations.type],
      set: values,
    })
    .returning()
  if (!row) throw new Error('No se pudo guardar la automatización')
  return row
}
