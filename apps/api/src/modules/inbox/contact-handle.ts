import { and, eq, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { leads } from '../../db/schema'
import { botCtx } from '../messaging/store'

/*
 * Nombre de usuario de WhatsApp (@usuario) por QR. Evolution API (según su versión) lo entrega
 * en el perfil del contacto (`fetchProfile`) y no dentro de cada mensaje; si no llega, el dato
 * simplemente queda vacío. Se guarda en `leads.channel_handle` sin «@» (igual que el de la
 * API de Meta); la web lo muestra como «@usuario» y la búsqueda de leads ya lo usa. Solo se
 * escribe si cambió; un perfil sin username no borra el guardado.
 */

type Deps = Pick<AppDeps, 'data'>

export const cleanHandle = (u: string | null | undefined): string | null => {
  const v = (u ?? '').trim().replace(/^@/, '')
  return v ? v.slice(0, 100) : null
}

export async function saveContactHandle(
  deps: Deps,
  tenantId: string,
  leadId: string,
  username: string | null | undefined,
): Promise<string | null> {
  const handle = cleanHandle(username)
  if (!handle) return null
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .update(leads)
      .set({ channelHandle: handle })
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.tenantId, tenantId),
          sql`${leads.channelHandle} is distinct from ${handle}`,
        ),
      ),
  )
  return handle
}
