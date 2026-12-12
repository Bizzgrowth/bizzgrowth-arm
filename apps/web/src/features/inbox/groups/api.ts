import {
  groupReadResultSchema,
  type InboxGroupItem,
  type InboxGroupList,
  inboxGroupDetailSchema,
  inboxGroupListSchema,
} from '@inmobiliaria/contracts'
import { type QueryClient, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'

/*
 * Grupos de WhatsApp en la Bandeja (`/v1/inbox/groups`): lista (con el interruptor de la
 * inmobiliaria), panel del grupo y «leído». El tiempo real (`message.created` con `group`) vuelve a
 * pedir la lista; el hilo es el de siempre (`messagesInfiniteQuery`).
 */

export const groupKeys = {
  all: ['inbox', 'groups'] as const,
  lists: () => [...groupKeys.all, 'list'] as const,
  list: (q: string | undefined) => [...groupKeys.all, 'list', q ?? ''] as const,
  detail: (id: string) => [...groupKeys.all, 'detail', id] as const,
}

export const groupsQuery = (q?: string, enabled = true) =>
  queryOptions({
    queryKey: groupKeys.list(q),
    queryFn: ({ signal }) =>
      api.get('/v1/inbox/groups', { query: q ? { q } : {}, schema: inboxGroupListSchema, signal }),
    staleTime: 15_000,
    enabled,
  })

export const groupDetailQuery = (id: string) =>
  queryOptions({
    queryKey: groupKeys.detail(id),
    queryFn: ({ signal }) =>
      api.get(`/v1/inbox/groups/${id}`, { schema: inboxGroupDetailSchema, signal }),
    staleTime: 30_000,
  })

/** ¿La conversación es un grupo ya cargado? (el tiempo real no la busca entre los clientes). */
export function isCachedGroup(qc: QueryClient, conversationId: string): boolean {
  return qc
    .getQueriesData<InboxGroupList>({ queryKey: groupKeys.lists() })
    .some(([, d]) => d?.items.some((i) => i.conversationId === conversationId))
}

/** Grupo de la lista cargada (para abrirlo sin esperar el panel). */
export function cachedGroup(qc: QueryClient, conversationId: string): InboxGroupItem | undefined {
  for (const [, d] of qc.getQueriesData<InboxGroupList>({ queryKey: groupKeys.lists() })) {
    const hit = d?.items.find((i) => i.conversationId === conversationId)
    if (hit) return hit
  }
  return undefined
}

/** Marca leído (personal): la fila pierde su contador al instante. */
export function useMarkGroupRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/inbox/groups/${id}/read`, undefined, { schema: groupReadResultSchema }),
    onMutate: (id) => {
      for (const [key, d] of qc.getQueriesData<InboxGroupList>({ queryKey: groupKeys.lists() })) {
        if (!d) continue
        qc.setQueryData<InboxGroupList>(key, {
          ...d,
          items: d.items.map((i) => (i.conversationId === id ? { ...i, unreadCount: 0 } : i)),
        })
      }
    },
  })
}
