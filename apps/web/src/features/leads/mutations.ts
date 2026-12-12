import {
  type BotPauseResult,
  botPauseResultSchema,
  type Conversation,
  deletedSchema,
  type LeadCreateInput,
  type LeadDetail,
  type LeadListItem,
  type LeadPropertyView,
  type LeadStatus,
  type LeadUpdateInput,
  leadDetailSchema,
  leadPropertyViewSchema,
  type Message,
  messageSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { type QueryClient, type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { type MessagesCache, refreshNewestMessages } from './messages-cache'
import { leadKeys } from './queries'

type Snapshot = [QueryKey, unknown][]

const restore = (qc: QueryClient, snapshot: Snapshot | undefined) => {
  for (const [key, data] of snapshot ?? []) qc.setQueryData(key, data)
}

type LeadPage = Paginated<LeadListItem>

/**
 * Cambia el estado de un lead dentro de una página del listado (pura, para el update
 * optimista). Si el lead no está en la página, devuelve la misma página.
 */
export function setStatusInPage(page: LeadPage, leadId: string, status: LeadStatus): LeadPage {
  if (!page.items.some((i) => i.id === leadId && i.status !== status)) return page
  return { ...page, items: page.items.map((i) => (i.id === leadId ? { ...i, status } : i)) }
}

/**
 * Cambio de estado (tarjeta, fila o detalle): optimista en listados y detalle, con reversión si
 * la API falla. Al terminar se refrescan listados (el lead puede salir del filtro) y conteos.
 */
export function useChangeLeadStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: LeadStatus }) =>
      api.patch(`/v1/leads/${id}/status`, { status }, { schema: leadDetailSchema }),
    meta: { successMessage: 'Estado del lead actualizado' },
    onMutate: async ({ id, status }) => {
      await qc.cancelQueries({ queryKey: leadKeys.lists() })
      const snapshot: Snapshot = [
        ...qc.getQueriesData<LeadPage>({ queryKey: leadKeys.lists() }),
        [leadKeys.detail(id), qc.getQueryData(leadKeys.detail(id))],
      ]
      qc.setQueriesData<LeadPage>({ queryKey: leadKeys.lists() }, (page) =>
        page ? setStatusInPage(page, id, status) : page,
      )
      qc.setQueryData<LeadDetail>(leadKeys.detail(id), (d) => (d ? { ...d, status } : d))
      return { snapshot }
    },
    onError: (_e, _v, ctx) => restore(qc, ctx?.snapshot),
    onSettled: (_d, _e, { id }) => {
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
      void qc.invalidateQueries({ queryKey: leadKeys.counts() })
      void qc.invalidateQueries({ queryKey: leadKeys.detail(id) })
    },
  })
}

/** PATCH parcial con vista previa optimista en el detalle (`preview` incluye datos derivados). */
export function useUpdateLead(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ patch }: { patch: LeadUpdateInput; preview?: Partial<LeadDetail> }) =>
      api.patch(`/v1/leads/${id}`, patch, { schema: leadDetailSchema }),
    onMutate: async ({ patch, preview }) => {
      await qc.cancelQueries({ queryKey: leadKeys.detail(id), exact: true })
      const previous = qc.getQueryData<LeadDetail>(leadKeys.detail(id))
      if (previous) {
        qc.setQueryData<LeadDetail>(leadKeys.detail(id), {
          ...previous,
          ...(patch as Partial<LeadDetail>),
          ...preview,
        })
      }
      return { previous }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(leadKeys.detail(id), ctx.previous)
    },
    onSuccess: (lead) => qc.setQueryData(leadKeys.detail(id), lead),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: leadKeys.counts() })
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
    },
  })
}

export function useCreateLead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: LeadCreateInput) =>
      api.post('/v1/leads', input, { schema: leadDetailSchema }),
    meta: { silentError: true, successMessage: 'Lead creado' },
    onSuccess: (lead) => {
      qc.setQueryData(leadKeys.detail(lead.id), lead)
      void qc.invalidateQueries({ queryKey: leadKeys.counts() })
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
    },
  })
}

export function useDeleteLead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/v1/leads/${id}`, { schema: deletedSchema }),
    meta: { successMessage: 'Lead eliminado' },
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: leadKeys.detail(id) })
      void qc.invalidateQueries({ queryKey: leadKeys.counts() })
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
    },
  })
}

/** Pausar / reanudar el bot (optimista en el detalle y en las conversaciones). */
export function useBotToggle(leadId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      paused,
      reason,
    }: {
      paused: boolean
      reason?: string
    }): Promise<BotPauseResult> =>
      paused
        ? api.post(
            `/v1/leads/${leadId}/bot/pause`,
            { reason: reason || 'manual' },
            { schema: botPauseResultSchema },
          )
        : api.post(`/v1/leads/${leadId}/bot/resume`, undefined, { schema: botPauseResultSchema }),
    onMutate: async ({ paused, reason }) => {
      await qc.cancelQueries({ queryKey: queryKeys.leads.conversation(leadId) })
      const snapshot: Snapshot = [
        [leadKeys.detail(leadId), qc.getQueryData(leadKeys.detail(leadId))],
        [leadKeys.conversations(leadId), qc.getQueryData(leadKeys.conversations(leadId))],
      ]
      qc.setQueryData<LeadDetail>(leadKeys.detail(leadId), (d) =>
        d ? { ...d, botPaused: paused } : d,
      )
      qc.setQueryData<{ items: Conversation[] }>(leadKeys.conversations(leadId), (d) =>
        d
          ? {
              items: d.items.map((c) =>
                c.status === 'closed'
                  ? c
                  : {
                      ...c,
                      botPaused: paused,
                      botPausedReason: paused ? reason || 'manual' : null,
                    },
              ),
            }
          : d,
      )
      return { snapshot }
    },
    onError: (_e, _v, ctx) => restore(qc, ctx?.snapshot),
    onSuccess: (_d, { paused }) => {
      void import('@/lib/toast').then(({ toast }) =>
        toast.success(paused ? 'Empleado IA en pausa para este lead' : 'Empleado IA reanudado'),
      )
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.leads.conversation(leadId) })
      void qc.invalidateQueries({ queryKey: leadKeys.detail(leadId), exact: true })
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
    },
  })
}

/** Respuesta manual: burbuja optimista "enviando…" con reversión si falla. */
export function useSendMessage(leadId: string, conversationId: string) {
  const qc = useQueryClient()
  const key = leadKeys.messages(conversationId)
  return useMutation({
    // También `{ content, replyToId }` (responder citando desde la Bandeja).
    mutationFn: (input: string | { content: string; replyToId?: string }) =>
      api.post(
        `/v1/conversations/${conversationId}/messages`,
        typeof input === 'string'
          ? { content: input, pauseBot: true }
          : { content: input.content, replyToId: input.replyToId, pauseBot: true },
        { schema: messageSchema },
      ),
    onMutate: async (input) => {
      const content = typeof input === 'string' ? input : input.content
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<MessagesCache>(key)
      const temp: Message = {
        id: `pending-${Date.now()}`,
        conversationId,
        role: 'assistant',
        content,
        whatsappMessageId: null,
        tokensUsed: 0,
        createdAt: new Date().toISOString(),
      }
      qc.setQueryData<MessagesCache>(key, (d) => {
        if (!d) return d
        const [newest, ...rest] = d.pages
        if (!newest) return d
        return { ...d, pages: [{ ...newest, items: [...newest.items, temp] }, ...rest] }
      })
      return { previous }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous)
    },
    onSuccess: () => {
      // El envío manual pausa el bot (pauseBot: true).
      qc.setQueryData<LeadDetail>(leadKeys.detail(leadId), (d) =>
        d ? { ...d, botPaused: true } : d,
      )
    },
    onSettled: () => {
      // Solo la página más reciente: invalidar recargaba todo el historial leído.
      void refreshNewestMessages(qc, conversationId)
      void qc.invalidateQueries({ queryKey: queryKeys.leads.conversation(leadId) })
    },
  })
}

export function useAddPropertyView(leadId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (propertyId: string) =>
      api.post(
        `/v1/leads/${leadId}/property-views`,
        { propertyId, source: 'manual' },
        { schema: leadPropertyViewSchema },
      ),
    meta: { successMessage: 'Propiedad agregada a sus vistas' },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: leadKeys.propertyViews(leadId) })
      void qc.invalidateQueries({ queryKey: leadKeys.detail(leadId), exact: true })
    },
  })
}

export function useRemovePropertyView(leadId: string) {
  const qc = useQueryClient()
  const key = leadKeys.propertyViews(leadId)
  return useMutation({
    mutationFn: (propertyId: string) =>
      api.delete(`/v1/leads/${leadId}/property-views/${propertyId}`, { schema: deletedSchema }),
    onMutate: async (propertyId) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<{ items: LeadPropertyView[] }>(key)
      qc.setQueryData<{ items: LeadPropertyView[] }>(key, (d) =>
        d ? { items: d.items.filter((v) => v.propertyId !== propertyId) } : d,
      )
      return { previous }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous)
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: key })
      void qc.invalidateQueries({ queryKey: leadKeys.detail(leadId), exact: true })
    },
  })
}
