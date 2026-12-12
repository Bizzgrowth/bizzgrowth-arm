import { externalSyncRefs } from '../schema'
import type { SeedCtx } from './context'

/**
 * un enlace externo por tenant — la página de Notion (archivada) de una propiedad que ya se
 * borró. Mínimo para que la tabla tenga filas de los dos tenants (pruebas de RLS) sin mostrar en
 * el panel un estado de una integración que el seed no configura (no hay propiedad que lo pinte).
 */
export async function seedExternalSync(ctx: SeedCtx) {
  const { tx, id, tenantId } = ctx
  await tx
    .insert(externalSyncRefs)
    .values({
      id: id('external-sync:notion-archived'),
      tenantId,
      entity: 'property',
      entityId: id('external-sync:deleted-property'),
      provider: 'notion',
      externalId: id('external-sync:notion-page'),
      status: 'removed',
    })
    .onConflictDoNothing()
}
