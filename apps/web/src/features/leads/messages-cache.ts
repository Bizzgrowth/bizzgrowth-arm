import type { Message, MessagePage } from '@inmobiliaria/contracts'
import { messagePageSchema } from '@inmobiliaria/contracts'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { leadKeys, MESSAGES_PAGE_SIZE } from './queries'

/*
 * Mensajes nuevos de una conversación SIN recargar todo el historial. Invalidar la consulta
 * infinita volvía a pedir TODAS las páginas cargadas, una tras otra: con 2000 mensajes leídos
 * eran ~67 peticiones por cada mensaje que llegaba por SSE. Aquí se pide solo la página más
 * reciente y se fusiona con la primera página guardada.
 */

export type MessagesCache = InfiniteData<MessagePage, string | null>

const isPending = (m: Message) => m.id.startsWith('pending-')

/**
 * Fusiona la página más reciente (`fresh`) con la caché. Devuelve `null` si hay un hueco (llegaron
 * más mensajes de los que caben en una página): entonces hay que recargar todo.
 */
export function mergeNewestPage(cache: MessagesCache, fresh: MessagePage): MessagesCache | null {
  const [newest, ...older] = cache.pages
  if (!newest) return { ...cache, pages: [fresh], pageParams: [null] }
  const firstFresh = fresh.items[0]
  if (!firstFresh) return cache
  const known = newest.items.filter((m) => !isPending(m))
  const lastKnown = known.at(-1)
  // Hueco: lo más viejo de la página nueva es posterior a lo último que teníamos y aún hay
  // mensajes anteriores a ella que no tenemos.
  if (lastKnown && fresh.nextBefore !== null && firstFresh.createdAt > lastKnown.createdAt) {
    return null
  }
  const olderIds = new Set(older.flatMap((p) => p.items.map((m) => m.id)))
  const freshIds = new Set(fresh.items.map((m) => m.id))
  const prefix = known.filter((m) => m.createdAt < firstFresh.createdAt && !freshIds.has(m.id))
  const items = [...prefix, ...fresh.items.filter((m) => !olderIds.has(m.id))]
  // Las conversaciones del hilo (separadores) también al día (p. ej. la anterior se cerró).
  const conversations = fresh.conversations ?? newest.conversations
  return {
    ...cache,
    pages: [{ ...newest, items, ...(conversations ? { conversations } : {}) }, ...older],
  }
}

/** Trae la página más reciente y la fusiona; si no se puede (hueco o sin caché), invalida. */
export async function refreshNewestMessages(qc: QueryClient, conversationId: string) {
  const key = leadKeys.messages(conversationId)
  const cache = qc.getQueryData<MessagesCache>(key)
  if (!cache || cache.pages.length <= 1) {
    await qc.invalidateQueries({ queryKey: key })
    return
  }
  try {
    const fresh = await api.get(`/v1/conversations/${conversationId}/messages`, {
      query: { limit: MESSAGES_PAGE_SIZE, thread: 'contact' },
      schema: messagePageSchema,
    })
    const current = qc.getQueryData<MessagesCache>(key)
    const merged = current ? mergeNewestPage(current, fresh) : null
    if (merged) qc.setQueryData(key, merged)
    else await qc.invalidateQueries({ queryKey: key })
  } catch {
    await qc.invalidateQueries({ queryKey: key })
  }
}
