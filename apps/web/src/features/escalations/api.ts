import {
  ESCALATION_STATUSES,
  type EscalationCategory,
  type EscalationDetail,
  type EscalationPriority,
  type EscalationStatus,
  escalationAttachmentSchema,
  escalationDetailSchema,
  escalationListItemSchema,
  messagePageSchema,
  paginatedSchema,
  userSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type QueryParams } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

export const ESCALATIONS_PAGE_SIZE = 20

/** Filtros del listado (reflejados en la URL). Sin `status` se listan todas. */
export interface EscalationFilters {
  status?: EscalationStatus
  priority?: EscalationPriority
  category?: EscalationCategory
  /** `me`, `unassigned` o id de usuario. */
  assigned?: string
  propertyId?: string
  q?: string
  page?: number
}

export const escalationKeys = {
  all: queryKeys.escalations.all,
  lists: queryKeys.escalations.lists,
  list: (f: EscalationFilters) => queryKeys.escalations.list({ ...f }),
  counts: (f: Omit<EscalationFilters, 'status' | 'page'>) =>
    [...queryKeys.escalations.all, 'counts', { ...f }] as const,
  detail: (id: string) => queryKeys.escalations.detail(id),
  messages: (conversationId: string) =>
    [...queryKeys.escalations.all, 'messages', conversationId] as const,
  team: () => queryKeys.users.list({ isActive: true, pageSize: 100 }),
}

function toQuery(f: EscalationFilters): QueryParams {
  return {
    status: f.status,
    priority: f.priority,
    problemCategory: f.category,
    assignedTo: f.assigned,
    propertyId: f.propertyId,
    search: f.q,
    page: f.page ?? 1,
    pageSize: ESCALATIONS_PAGE_SIZE,
    sort: 'createdAt',
    order: 'desc',
  }
}

const listSchema = paginatedSchema(escalationListItemSchema)

export const escalationListQueryOptions = (f: EscalationFilters) =>
  queryOptions({
    queryKey: escalationKeys.list(f),
    queryFn: ({ signal }) =>
      api.get('/v1/escalations', { schema: listSchema, query: toQuery(f), signal }),
    staleTime: STALE_TIMES.escalations,
    placeholderData: keepPreviousData,
  })

export type EscalationCounts = Record<EscalationStatus | 'all', number>

/**
 * Conteo por estado para el filtro de estado ("Todas" + uno por estado). La API no tiene
 * endpoint de conteos: se piden páginas de tamaño 1 con los mismos filtros y se lee `total`
 * ("Todas" es la petición sin `status`).
 */
export const escalationCountsQueryOptions = (f: Omit<EscalationFilters, 'status' | 'page'>) =>
  queryOptions({
    queryKey: escalationKeys.counts(f),
    queryFn: async ({ signal }) => {
      const totals = await Promise.all(
        [undefined, ...ESCALATION_STATUSES].map((status) =>
          api
            .get('/v1/escalations', {
              schema: listSchema,
              query: { ...toQuery({ ...f, status }), pageSize: 1, page: 1 },
              signal,
            })
            .then((r) => [status ?? 'all', r.total] as const),
        ),
      )
      return Object.fromEntries(totals) as EscalationCounts
    },
    staleTime: STALE_TIMES.escalations,
    placeholderData: keepPreviousData,
  })

export const escalationDetailQueryOptions = (id: string) =>
  queryOptions({
    queryKey: escalationKeys.detail(id),
    queryFn: ({ signal }) =>
      api.get(`/v1/escalations/${id}`, { schema: escalationDetailSchema, signal }),
    staleTime: STALE_TIMES.escalations,
  })

export const conversationExcerptQueryOptions = (conversationId: string) =>
  queryOptions({
    queryKey: escalationKeys.messages(conversationId),
    queryFn: ({ signal }) =>
      api.get(`/v1/conversations/${conversationId}/messages`, {
        schema: messagePageSchema,
        query: { limit: 12 },
        signal,
      }),
    staleTime: STALE_TIMES.leads,
  })

export const teamQueryOptions = () =>
  queryOptions({
    queryKey: escalationKeys.team(),
    queryFn: ({ signal }) =>
      api.get('/v1/users', {
        schema: paginatedSchema(userSchema),
        query: { isActive: true, pageSize: 100 },
        signal,
      }),
    staleTime: STALE_TIMES.users,
    select: (d) => d.items.filter((u) => u.role !== 'read_only' && u.status === 'active'),
  })

/** Mutaciones del detalle: actualizan la caché del detalle y refrescan listados y conteos. */
export function useEscalationActions(id: string) {
  const qc = useQueryClient()
  const detailKey = escalationKeys.detail(id)

  const settle = (data: EscalationDetail) => {
    qc.setQueryData(detailKey, data)
    void qc.invalidateQueries({ queryKey: escalationKeys.lists() })
    void qc.invalidateQueries({ queryKey: [...escalationKeys.all, 'counts'] })
    void qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
  }

  const post = (path: string, body?: unknown) =>
    api.post(`/v1/escalations/${id}${path}`, body, { schema: escalationDetailSchema })

  /** Asignar (por defecto a uno mismo) con actualización optimista del estado. */
  const assign = useMutation({
    mutationFn: (v: { userId?: string; optimisticUserId: string }) =>
      post('/assign', v.userId ? { userId: v.userId } : {}),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: detailKey })
      const prev = qc.getQueryData<EscalationDetail>(detailKey)
      if (prev) {
        qc.setQueryData<EscalationDetail>(detailKey, {
          ...prev,
          status: 'in_progress',
          assignedTo: v.optimisticUserId,
        })
      }
      return { prev }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(detailKey, ctx.prev)
    },
    onSuccess: settle,
    meta: { successMessage: 'Escalación asignada' },
  })

  const resolve = useMutation({
    mutationFn: async (v: {
      resolutionNotes?: string
      reactivateBot: boolean
      conversationId: string | null
    }) => {
      // Una sola petición: la API resuelve y, si se pide, reactiva el bot en la misma transacción.
      const data = await post('/resolve', {
        resolutionNotes: v.resolutionNotes?.trim() || undefined,
        unpauseBot: v.reactivateBot && v.conversationId !== null,
      })
      if (v.reactivateBot && data.conversation) {
        return { ...data, conversation: { ...data.conversation, botPaused: false } }
      }
      return data
    },
    onSuccess: settle,
    meta: { successMessage: 'Escalación marcada como resuelta' },
  })

  const close = useMutation({
    mutationFn: (resolutionNotes: string) => post('/close', { resolutionNotes }),
    onSuccess: settle,
    meta: { successMessage: 'Escalación cerrada' },
  })

  const reopen = useMutation({
    mutationFn: (note: string) => post('/reopen', { note }),
    onSuccess: settle,
    meta: { successMessage: 'Escalación reabierta' },
  })

  const addNote = useMutation({
    mutationFn: (note: string) => post('/notes', { note }),
    onSuccess: settle,
    meta: { successMessage: 'Nota agregada' },
  })

  const setPriority = useMutation({
    mutationFn: (priority: EscalationPriority) =>
      api.patch(`/v1/escalations/${id}`, { priority }, { schema: escalationDetailSchema }),
    onMutate: async (priority) => {
      await qc.cancelQueries({ queryKey: detailKey })
      const prev = qc.getQueryData<EscalationDetail>(detailKey)
      if (prev) qc.setQueryData<EscalationDetail>(detailKey, { ...prev, priority })
      return { prev }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(detailKey, ctx.prev)
    },
    onSuccess: settle,
    meta: { successMessage: 'Prioridad actualizada' },
  })

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api.post(`/v1/escalations/${id}/attachments`, form, {
        schema: escalationAttachmentSchema,
      })
    },
    onSuccess: (att) => {
      qc.setQueryData<EscalationDetail>(detailKey, (prev) =>
        prev
          ? {
              ...prev,
              attachments: [...prev.attachments, att],
              attachmentsCount: prev.attachmentsCount + 1,
            }
          : prev,
      )
      void qc.invalidateQueries({ queryKey: detailKey })
      void qc.invalidateQueries({ queryKey: escalationKeys.lists() })
    },
    meta: { successMessage: 'Adjunto subido' },
  })

  const removeAttachment = useMutation({
    mutationFn: (attachmentId: string) =>
      api.delete(`/v1/escalations/${id}/attachments/${attachmentId}`),
    onMutate: async (attachmentId) => {
      await qc.cancelQueries({ queryKey: detailKey })
      const prev = qc.getQueryData<EscalationDetail>(detailKey)
      if (prev) {
        qc.setQueryData<EscalationDetail>(detailKey, {
          ...prev,
          attachments: prev.attachments.filter((a) => a.id !== attachmentId),
          attachmentsCount: Math.max(0, prev.attachmentsCount - 1),
        })
      }
      return { prev }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(detailKey, ctx.prev)
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: detailKey }),
    meta: { successMessage: 'Adjunto eliminado' },
  })

  return { assign, resolve, close, reopen, addNote, setPriority, upload, removeAttachment }
}
