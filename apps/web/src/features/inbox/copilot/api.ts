import {
  copilotHistoryListSchema,
  copilotHistoryPageSchema,
  copilotTeamMatchSchema,
} from '@inmobiliaria/contracts'
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api-client'

/*
 * Bandeja › «Copiloto» (solo administradores, `settings:manage`): los chats del copiloto del
 * equipo, cada hilo de SOLO LECTURA y el aviso «esta persona es del equipo» en un chat de cliente.
 * El copiloto no emite tiempo real: la lista y el hilo abierto se refrescan solos cada 30 s.
 */

export const copilotKeys = {
  all: ['inbox', 'copilot'] as const,
  chats: () => [...copilotKeys.all, 'chats'] as const,
  thread: (chat: string) => [...copilotKeys.all, 'thread', chat] as const,
  match: (leadId: string) => [...copilotKeys.all, 'match', leadId] as const,
}

const REFRESH_MS = 30_000

export const copilotChatsQuery = () =>
  queryOptions({
    queryKey: copilotKeys.chats(),
    queryFn: ({ signal }) =>
      api.get('/v1/tenant/copilot/history', { schema: copilotHistoryListSchema, signal }),
    staleTime: 15_000,
    refetchInterval: REFRESH_MS,
    select: (d) => d.items,
  })

export const copilotThreadQuery = (chat: string) =>
  infiniteQueryOptions({
    queryKey: copilotKeys.thread(chat),
    queryFn: ({ pageParam, signal }) =>
      api.get('/v1/tenant/copilot/history/thread', {
        query: { chat, before: pageParam ?? undefined },
        schema: copilotHistoryPageSchema,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    staleTime: 15_000,
    refetchInterval: REFRESH_MS,
  })

export const copilotTeamMatchQuery = (leadId: string) =>
  queryOptions({
    queryKey: copilotKeys.match(leadId),
    queryFn: ({ signal }) =>
      api.get(`/v1/tenant/copilot/history/lead/${leadId}`, {
        schema: copilotTeamMatchSchema,
        signal,
      }),
    staleTime: 5 * 60_000,
    retry: false,
    select: (d) => d.match,
  })
