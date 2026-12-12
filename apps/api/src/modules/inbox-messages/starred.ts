import type { InboxMediaSettingsView, StarredPage } from '@inmobiliaria/contracts'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { conversations, leads, messageStars, messages, tenants } from '../../db/schema'
import type { Scope } from '../../lib/scope'
import { contactConversationIds } from '../inbox/contact-thread'
import { readSettings } from '../settings/mappers'
import { decorateMessages } from './decorate'

/** `GET /v1/inbox/starred`: MIS destacados (recientes primero), opcionalmente de un chat. */
export async function listStarred(
  scope: Scope,
  q: { conversationId?: string; limit: number },
): Promise<StarredPage> {
  return scope.db.read(async (tx) => {
    // los de un chat = los de todo el hilo del contacto.
    const ids = q.conversationId ? await contactConversationIds(tx, q.conversationId) : null
    const rows = await tx
      .select({
        m: messages,
        starredAt: messageStars.createdAt,
        leadId: leads.id,
        leadName: leads.name,
      })
      .from(messageStars)
      .innerJoin(messages, eq(messages.id, messageStars.messageId))
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(leads, eq(leads.id, conversations.leadId))
      .where(
        and(
          eq(messageStars.userId, scope.auth.userId),
          isNull(messages.hiddenAt),
          ids ? inArray(messageStars.conversationId, ids) : undefined,
        ),
      )
      .orderBy(desc(messageStars.createdAt))
      .limit(q.limit)
    const decorated = await decorateMessages(
      tx,
      scope,
      rows.map((r) => r.m),
    )
    return {
      items: rows.flatMap((r, i) => {
        const message = decorated[i]
        return message
          ? [
              {
                message,
                conversationId: r.m.conversationId,
                leadId: r.leadId,
                leadName: r.leadName,
                starredAt: r.starredAt.toISOString(),
              },
            ]
          : []
      }),
    }
  })
}

/** `GET /v1/inbox/media-settings`: lo que la Bandeja necesita de Configuración › Bandeja (todos los roles). */
export async function inboxSettingsView(scope: Scope): Promise<InboxMediaSettingsView> {
  const [t] = await scope.db.read((tx) =>
    tx
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, scope.auth.tenant.id)),
  )
  return { settings: readSettings(t?.settings).inbox }
}
