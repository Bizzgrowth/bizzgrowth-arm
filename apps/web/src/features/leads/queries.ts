import {
  appointmentItemSchema,
  conversationSchema,
  type LeadStatus,
  leadBoardSchema,
  leadDetailSchema,
  leadListItemSchema,
  leadPropertyViewSchema,
  messagePageSchema,
  messagingChannelSchema,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { infiniteQueryOptions, keepPreviousData, queryOptions } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'
import { LEAD_STATUS_ORDER, type LeadSearch, toLeadCountsQuery, toLeadListQuery } from './search'

export const MESSAGES_PAGE_SIZE = 30

/** Claves derivadas de `queryKeys.leads` (nunca escritas a mano). */
export const leadKeys = {
  ...queryKeys.leads,
  counts: () => [...queryKeys.leads.all, 'counts'] as const,
  count: (filters: Record<string, unknown>) => [...queryKeys.leads.all, 'counts', filters] as const,
  conversations: (leadId: string) => [...queryKeys.leads.conversation(leadId), 'list'] as const,
  messages: (conversationId: string) =>
    [...queryKeys.leads.all, 'messages', conversationId] as const,
  propertyViews: (leadId: string) => [...queryKeys.leads.detail(leadId), 'property-views'] as const,
  appointments: (leadId: string) => [...queryKeys.appointments.list({ leadId, pageSize: 10 })],
  channels: () => [...queryKeys.tenant.all, 'whatsapp-channels'] as const,
}

const listSchema = paginatedSchema(leadListItemSchema)

export type LeadStatusCounts = Record<LeadStatus | 'all', number>

/**
 * Conteo por estado para los chips del filtro, con los mismos filtros del listado (búsqueda,
 * origen y asesor). Una sola petición: `GET /v1/leads/board?perColumn=1` devuelve el total de
 * cada estado; "Todos" es la suma.
 */
export const leadStatusCountsQuery = (search: LeadSearch) => {
  const filters = toLeadCountsQuery(search)
  return queryOptions({
    queryKey: leadKeys.count(filters),
    queryFn: ({ signal }) =>
      api.get('/v1/leads/board', {
        query: { ...filters, perColumn: 1 },
        schema: leadBoardSchema,
        signal,
      }),
    select: (board): LeadStatusCounts => {
      const counts = Object.fromEntries(LEAD_STATUS_ORDER.map((s) => [s, 0])) as Record<
        LeadStatus,
        number
      >
      for (const c of board.columns) counts[c.status] = c.total
      return { ...counts, all: board.columns.reduce((n, c) => n + c.total, 0) }
    },
    staleTime: STALE_TIMES.leads,
    placeholderData: keepPreviousData,
  })
}

export const leadListQuery = (search: LeadSearch) => {
  const query = toLeadListQuery(search)
  return queryOptions({
    queryKey: leadKeys.list(query),
    queryFn: ({ signal }) => api.get('/v1/leads', { query, schema: listSchema, signal }),
    staleTime: STALE_TIMES.leads,
    placeholderData: keepPreviousData,
  })
}

export const leadDetailQuery = (id: string) =>
  queryOptions({
    queryKey: leadKeys.detail(id),
    queryFn: ({ signal }) => api.get(`/v1/leads/${id}`, { schema: leadDetailSchema, signal }),
    staleTime: STALE_TIMES.leads,
  })

export const leadConversationsQuery = (leadId: string) =>
  queryOptions({
    queryKey: leadKeys.conversations(leadId),
    queryFn: ({ signal }) =>
      api.get(`/v1/leads/${leadId}/conversations`, {
        schema: z.object({ items: z.array(conversationSchema) }),
        signal,
      }),
    staleTime: STALE_TIMES.leads,
    select: (d) => d.items,
  })

/**
 * Mensajes por cursor: cada página trae los anteriores a `before` en orden ascendente. El
 * hilo del CONTACTO (esta conversación y sus anteriores, `thread=contact`, un chat por persona) con
 * `conversations` en cada página para el separador «Conversación cerrada…».
 */
export const messagesInfiniteQuery = (conversationId: string) =>
  infiniteQueryOptions({
    queryKey: leadKeys.messages(conversationId),
    queryFn: ({ pageParam, signal }) =>
      api.get(`/v1/conversations/${conversationId}/messages`, {
        query: { before: pageParam ?? undefined, limit: MESSAGES_PAGE_SIZE, thread: 'contact' },
        schema: messagePageSchema,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    staleTime: STALE_TIMES.leads,
  })

export const leadPropertyViewsQuery = (leadId: string) =>
  queryOptions({
    queryKey: leadKeys.propertyViews(leadId),
    queryFn: ({ signal }) =>
      api.get(`/v1/leads/${leadId}/property-views`, {
        schema: z.object({ items: z.array(leadPropertyViewSchema) }),
        signal,
      }),
    staleTime: STALE_TIMES.leads,
    select: (d) => d.items,
  })

export const leadAppointmentsQuery = (leadId: string) =>
  queryOptions({
    queryKey: leadKeys.appointments(leadId),
    queryFn: ({ signal }) =>
      api.get('/v1/appointments', {
        query: { leadId, pageSize: 10, sort: 'scheduledAt', order: 'desc' },
        schema: paginatedSchema(appointmentItemSchema),
        signal,
      }),
    staleTime: STALE_TIMES.appointments,
    select: (d) => d.items,
  })
/** Canales de mensajería del tenant (para habilitar la respuesta manual por el canal del lead). */
/** Canales de WhatsApp (para habilitar la respuesta manual). */
export const whatsappChannelsQuery = () =>
  queryOptions({
    queryKey: leadKeys.channels(),
    queryFn: ({ signal }) =>
      // Todos los canales (WhatsApp, Instagram, Messenger): la respuesta sale por el del lead.
      api.get('/v1/channels', {
        schema: z.object({ items: z.array(messagingChannelSchema) }),
        signal,
      }),
    staleTime: STALE_TIMES.tenantSettings,
    retry: false,
    select: (d) => d.items,
  })
