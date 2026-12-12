import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations, whatsappGroups } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { botCtx } from '../messaging/store'
import type { ResolvedChannel } from '../whatsapp/channels'

/*
 * Fila del GRUPO (`whatsapp_groups`) y su conversación: se crean la primera vez que llega
 * un mensaje del grupo por esa línea (nunca un lead). El nombre del grupo se lee de Evolution
 * (`/group/fetchAllGroups`, el mismo de Avisos) como máximo una vez al día; si falla, se reintenta
 * en una hora y el chat se llama «Grupo de WhatsApp» mientras tanto.
 */

export type GroupRow = typeof whatsappGroups.$inferSelect
export type GroupConversationRow = typeof conversations.$inferSelect

const DAY_MS = 24 * 60 * 60_000
const RETRY_MS = 60 * 60_000

/** Grupo y conversación de (línea, grupo), creándolos si no existen. */
export async function ensureGroupChat(
  tx: Tx,
  a: { tenantId: string; channelId: string; jid: string },
): Promise<{ group: GroupRow; conv: GroupConversationRow }> {
  await tx
    .insert(whatsappGroups)
    .values({ tenantId: a.tenantId, channelId: a.channelId, jid: a.jid })
    .onConflictDoNothing()
  const [group] = await tx
    .select()
    .from(whatsappGroups)
    .where(and(eq(whatsappGroups.channelId, a.channelId), eq(whatsappGroups.jid, a.jid)))
    .limit(1)
  if (!group || group.tenantId !== a.tenantId) throw new Error('grupo de otra inmobiliaria')
  await tx
    .insert(conversations)
    .values({ tenantId: a.tenantId, groupId: group.id, status: 'active' })
    .onConflictDoNothing()
  const [conv] = await tx
    .select()
    .from(conversations)
    .where(eq(conversations.groupId, group.id))
    .limit(1)
  if (!conv) throw new Error('sin conversación del grupo')
  return { group, conv }
}

/** ¿Toca volver a leer el nombre del grupo? (sin nombre, o leído hace más de un día) */
export function nameIsStale(group: GroupRow, now: Date): boolean {
  if (!group.nameFetchedAt) return true
  return now.getTime() - group.nameFetchedAt.getTime() >= DAY_MS
}

/**
 * Lee el asunto del grupo en Evolution y lo guarda. Nunca rompe el guardado del mensaje: si falla
 * queda para dentro de una hora (`name_fetched_at` = ahora − 23 h).
 */
export async function refreshGroupName(
  deps: Pick<PipelineDeps, 'data' | 'logger' | 'integrations'>,
  channel: ResolvedChannel | null,
  group: GroupRow,
): Promise<string | null> {
  const now = deps.integrations.clock.now()
  let name: string | null = null
  let fetchedAt = now
  try {
    if (!channel?.provider.listGroups) throw new Error('la vía no lista grupos')
    const list = await channel.provider.listGroups()
    const found = list.find((g) => g.id === group.jid)
    name = found && found.name !== found.id ? found.name.trim().slice(0, 200) || null : null
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err) }, 'grupos: no se pudo leer el nombre del grupo')
    fetchedAt = new Date(now.getTime() - DAY_MS + RETRY_MS)
  }
  await deps.data.withTenant(botCtx(group.tenantId), (tx) =>
    tx
      .update(whatsappGroups)
      .set({ ...(name ? { name } : {}), nameFetchedAt: fetchedAt })
      .where(eq(whatsappGroups.id, group.id)),
  )
  return name ?? group.name
}
