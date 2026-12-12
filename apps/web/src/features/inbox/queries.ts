import {
  type InboxItem,
  type InboxPage,
  inboxCountsSchema,
  inboxItemSchema,
  inboxPageSchema,
  whatsappNumberSchema,
} from '@inmobiliaria/contracts'
import {
  type InfiniteData,
  infiniteQueryOptions,
  keepPreviousData,
  type QueryClient,
  queryOptions,
} from '@tanstack/react-query'
import { z } from 'zod'
import { api, type QueryParams } from '@/lib/api-client'
import { STALE_TIMES } from '@/lib/stale-times'
import { keepDeliveryForward } from './delivery'
import type { InboxSearch } from './search'

/*
 * Consultas de la bandeja: lista por cursor (`GET /v1/inbox`), conteos por filtro, una fila
 * (`GET /v1/inbox/:id`, para el tiempo real sin recargar la lista) y las bandejas de WhatsApp
 * (`GET /v1/whatsapp/numbers`, filtro "número").
 */

export const INBOX_PAGE_SIZE = 30

export const inboxKeys = {
  all: ['inbox'] as const,
  lists: () => [...inboxKeys.all, 'list'] as const,
  list: (f: ListFilters) => [...inboxKeys.all, 'list', f] as const,
  counts: (f: CountFilters) => [...inboxKeys.all, 'counts', f] as const,
  countsAll: () => [...inboxKeys.all, 'counts'] as const,
  item: (id: string) => [...inboxKeys.all, 'item', id] as const,
  numbers: () => [...inboxKeys.all, 'numbers'] as const,
}

export type ListFilters = Omit<InboxSearch, 'c' | 'v' | 'cp' | 'g'>
export type CountFilters = Pick<InboxSearch, 'channel' | 'numberId'>

/** Filtro de la URL → consulta de la API. */
export function listQuery(f: ListFilters): QueryParams {
  return {
    channel: f.channel,
    numberId: f.numberId,
    q: f.q,
    status: f.status,
    unread: f.f === 'unread' ? 'true' : undefined,
    mine: f.f === 'mine' ? 'true' : undefined,
    escalated: f.f === 'escalated' ? 'true' : undefined,
    bot: f.f === 'paused' ? 'paused' : undefined,
    archived: f.f === 'archived' ? 'true' : undefined,
    blocked: f.f === 'blocked' ? 'true' : undefined,
    contacts: f.f === 'contacts' ? 'true' : undefined,
    spam: f.f === 'spam' ? 'true' : undefined,
    labelId: f.label,
  }
}

export const inboxListQuery = (f: ListFilters) =>
  infiniteQueryOptions({
    queryKey: inboxKeys.list(f),
    queryFn: ({ pageParam, signal }) =>
      api.get('/v1/inbox', {
        query: { ...listQuery(f), limit: INBOX_PAGE_SIZE, cursor: pageParam ?? undefined },
        schema: inboxPageSchema,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  })

export const inboxCountsQuery = (f: CountFilters, enabled = true) =>
  queryOptions({
    queryKey: inboxKeys.counts(f),
    queryFn: ({ signal }) =>
      api.get('/v1/inbox/counts', {
        query: { channel: f.channel, numberId: f.numberId },
        schema: inboxCountsSchema,
        signal,
      }),
    staleTime: 15_000,
    enabled,
  })

export const inboxItemQuery = (id: string) =>
  queryOptions({
    queryKey: inboxKeys.item(id),
    queryFn: ({ signal }) => api.get(`/v1/inbox/${id}`, { schema: inboxItemSchema, signal }),
    staleTime: 15_000,
  })

export const inboxNumbersQuery = () =>
  queryOptions({
    queryKey: inboxKeys.numbers(),
    queryFn: ({ signal }) =>
      api.get('/v1/whatsapp/numbers', {
        schema: z.object({ items: z.array(whatsappNumberSchema) }),
        signal,
      }),
    staleTime: STALE_TIMES.tenantSettings,
    retry: false,
    select: (d) => d.items.filter((n) => !n.archivedAt),
  })

type ListCache = InfiniteData<InboxPage, string | null>

/** Busca la fila en las listas ya cargadas (para abrir el chat sin esperar). */
export function findCachedItem(qc: QueryClient, id: string): InboxItem | undefined {
  for (const [, data] of qc.getQueriesData<ListCache>({ queryKey: inboxKeys.lists() })) {
    for (const page of data?.pages ?? []) {
      const hit = [...(page.pinned ?? []), ...page.items].find((i) => i.conversationId === id)
      if (hit) return hit
    }
  }
  return undefined
}

/** Conversaciones ya cargadas de un lead (la foto de perfil cambió). */
export function cachedConversationsOfLead(qc: QueryClient, leadId: string): string[] {
  const ids = new Set<string>()
  for (const [, data] of qc.getQueriesData<ListCache>({ queryKey: inboxKeys.lists() })) {
    for (const page of data?.pages ?? []) {
      for (const i of [...(page.pinned ?? []), ...page.items]) {
        if (i.lead.id === leadId) ids.add(i.conversationId)
      }
    }
  }
  return [...ids]
}

/**
 * Reemplaza la fila en todas las listas cargadas y la sube al principio si trae un mensaje más
 * reciente. Devuelve `false` si no estaba en ninguna (hay que recargar la primera página).
 * Una fila por contacto: si el contacto empezó otra conversación, su fila (con el id
 * anterior) se reemplaza por la nueva en vez de quedar dos.
 */
export function upsertCachedItem(qc: QueryClient, incoming: InboxItem): boolean {
  let found = false
  qc.setQueriesData<ListCache>({ queryKey: inboxKeys.lists() }, (data) => {
    if (!data) return data
    const all = data.pages.flatMap((p) => [...p.items, ...(p.pinned ?? [])])
    const prev =
      all.find((i) => i.conversationId === incoming.conversationId) ??
      all.find((i) => i.lead.id === incoming.lead.id)
    if (!prev) return data
    const same = (i: InboxItem) => i.conversationId === prev.conversationId
    found = true
    // Una fila más vieja (respuestas cruzadas) no devuelve «leído» a «entregado».
    const item = keepDeliveryForward(prev, incoming)
    // Un fijado se reemplaza en su lugar (arriba, fuera del orden por fecha).
    const inPinned = data.pages[0]?.pinned?.some(same)
    if (inPinned) {
      const [head, ...rest] = data.pages
      if (!head) return data
      const pinned = head.pinned.map((i) => (same(i) ? item : i))
      return { ...data, pages: [{ ...head, pinned }, ...rest] }
    }
    const first = data.pages[0]?.items[0]
    const moveUp =
      item.lastMessage && first && !same(first)
        ? (first.lastMessage?.at ?? '') < item.lastMessage.at
        : false
    const pages = data.pages.map((p) => ({
      ...p,
      items: moveUp ? p.items.filter((i) => !same(i)) : p.items.map((i) => (same(i) ? item : i)),
    }))
    if (moveUp && pages[0]) pages[0] = { ...pages[0], items: [item, ...pages[0].items] }
    return { ...data, pages }
  })
  qc.setQueryData<InboxItem>(inboxKeys.item(incoming.conversationId), (prev) =>
    keepDeliveryForward(prev, incoming),
  )
  return found
}

/** Quita la fila de todas las listas cargadas (chat eliminado o que ya no existe). */
export function removeCachedItem(qc: QueryClient, id: string) {
  qc.setQueriesData<ListCache>({ queryKey: inboxKeys.lists() }, (data) => {
    if (!data) return data
    const has = data.pages.some((p) =>
      [...p.items, ...(p.pinned ?? [])].some((i) => i.conversationId === id),
    )
    if (!has) return data
    return {
      ...data,
      pages: data.pages.map((p) => ({
        ...p,
        items: p.items.filter((i) => i.conversationId !== id),
        pinned: (p.pinned ?? []).filter((i) => i.conversationId !== id),
      })),
    }
  })
  // La del chat abierto (observada) se queda: la bandeja lo cierra al enterarse.
  qc.removeQueries({ queryKey: inboxKeys.item(id), exact: true, type: 'inactive' })
}

/** Vuelve a pedir UNA fila y la reemplaza en las listas (tras responder, tomar o un evento). */
export async function refreshInboxItem(qc: QueryClient, id: string): Promise<boolean> {
  try {
    const item = await api.get(`/v1/inbox/${id}`, { schema: inboxItemSchema })
    return upsertCachedItem(qc, item)
  } catch {
    return false
  }
}
