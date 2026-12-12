import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { tenants } from '../../db/schema'

/*
 * Repositorio del tenant (configuración). RLS: cualquier miembro LEE su tenant; solo un admin
 * ACTUALIZA (`name, slug, logo_url, settings, public_settings, bot_prompt`). Nunca INSERT/DELETE.
 */

export type TenantRow = typeof tenants.$inferSelect

export async function findById(tx: Tx, id: string): Promise<TenantRow | null> {
  const [row] = await tx.select().from(tenants).where(eq(tenants.id, id)).limit(1)
  return row ?? null
}

/** `SELECT … FOR UPDATE` para fusionar los documentos JSON sin carreras entre dos PATCH. */
export async function findForUpdate(tx: Tx, id: string): Promise<TenantRow | null> {
  const [row] = await tx.select().from(tenants).where(eq(tenants.id, id)).limit(1).for('update')
  return row ?? null
}

export async function update(
  tx: Tx,
  id: string,
  values: Partial<
    Pick<
      typeof tenants.$inferInsert,
      | 'name'
      | 'slug'
      | 'logoUrl'
      | 'logoSourceUrl'
      | 'logoCrop'
      | 'settings'
      | 'publicSettings'
      | 'botPrompt'
    >
  >,
): Promise<TenantRow | null> {
  const [row] = await tx.update(tenants).set(values).where(eq(tenants.id, id)).returning()
  return row ?? null
}
