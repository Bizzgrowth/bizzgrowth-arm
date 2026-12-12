import { defaultAssistantMenusConfig } from '@inmobiliaria/contracts'
import { messageFormats } from '../schema'
import type { SeedCtx } from './context'

/**
 * «Mensajes con opciones» de ejemplo para los dos tenants (las pruebas de RLS exigen filas
 * de ambos en cada tabla de tenant). Los valores por defecto del código con el cierre encendido y
 * el pie de la API oficial con el nombre de la inmobiliaria, como lo dejaría un administrador.
 * Idempotente (id determinista).
 */
export async function seedMessageFormats(ctx: SeedCtx) {
  const { tx, t, id, tenantId } = ctx
  const config = defaultAssistantMenusConfig()
  config.menus.closing.enabled = true
  config.official.footer = t.name.slice(0, 60)
  await tx
    .insert(messageFormats)
    .values({
      id: id('message-formats:assistant_menus'),
      tenantId,
      kind: 'assistant_menus',
      config,
    })
    .onConflictDoNothing()
}
