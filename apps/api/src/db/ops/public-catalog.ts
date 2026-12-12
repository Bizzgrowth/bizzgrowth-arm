import { sql } from 'drizzle-orm'
import type { Db, Tx } from '../client'

/**
 * Lecturas del catálogo público (`/p/:slug`) sin sesión. Usa el pool de app_user pero
 * dentro de la transacción baja a `app_public` (NOLOGIN), que solo puede leer las vistas
 * `public_catalog_tenants` / `public_catalog_properties` y las columnas públicas de sus
 * tablas base (sin settings, bot_prompt, plan, credenciales, dueños ni correos).
 * Reemplaza las políticas `anon` de v1 (que exponían tokens Meta y QR de WhatsApp).
 */
export async function withPublicCatalog<T>(appDb: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return appDb.transaction(
    async (tx) => {
      await tx.execute(sql`set local role app_public`)
      return fn(tx)
    },
    { accessMode: 'read only' },
  )
}
