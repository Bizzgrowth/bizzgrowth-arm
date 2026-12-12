import { escalationListItemSchema, paginatedSchema } from '@inmobiliaria/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { inboxKeys } from '@/features/inbox/queries'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { escalationDetailQueryOptions, escalationKeys, useEscalationActions } from '../api'
import { ResolveDialog } from './action-dialogs'

/*
 * «Marcar como resuelta» fuera del detalle: desde la lista de Escalaciones (por id) y desde
 * el chat de la Bandeja (por cliente: resuelve todas las escalaciones abiertas de ese chat). Mismo
 * diálogo que el detalle: nota opcional y, si el Empleado IA está en pausa, reactivarlo en el mismo
 * paso.
 */

/** Desde la lista: carga el detalle (para saber si el Empleado IA está en pausa) y resuelve. */
export function ResolveEscalationDialog({
  escalationId,
  open,
  onOpenChange,
}: {
  escalationId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const detail = useQuery({ ...escalationDetailQueryOptions(escalationId), enabled: open })
  const actions = useEscalationActions(escalationId)
  const conversation = detail.data?.conversation ?? null
  return (
    <ResolveDialog
      open={open}
      onOpenChange={onOpenChange}
      botPaused={conversation?.botPaused ?? false}
      hasConversation={Boolean(conversation)}
      loading={actions.resolve.isPending || detail.isPending}
      onSubmit={(v) =>
        actions.resolve.mutate(
          {
            resolutionNotes: v.resolutionNotes,
            reactivateBot: v.reactivateBot,
            conversationId: conversation?.id ?? null,
          },
          { onSuccess: () => onOpenChange(false) },
        )
      }
    />
  )
}

const openOfLeadSchema = paginatedSchema(escalationListItemSchema)

/** Escalaciones abiertas (o en gestión) de un cliente: las que mantienen «escalado» su chat. */
export function useOpenEscalationsOfLead(leadId: string, enabled = true) {
  return useQuery({
    queryKey: [...escalationKeys.all, 'of-lead', leadId],
    queryFn: ({ signal }) =>
      api
        .get('/v1/escalations', {
          schema: openOfLeadSchema,
          query: { leadId, status: 'open,in_progress', pageSize: 20 },
          signal,
        })
        .then((r) => r.items),
    enabled,
    staleTime: 5_000,
  })
}

/** Resuelve todas las escalaciones abiertas del cliente y, si se pide, reactiva el Empleado IA. */
function useResolveLeadEscalations() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: {
      ids: string[]
      conversationId: string
      note?: string
      reactivateBot: boolean
    }) => {
      // Chat marcado «escalado» sin escalación abierta (se resolvió aparte): basta devolverlo.
      if (v.ids.length === 0 && v.reactivateBot) {
        await api.post(`/v1/conversations/${v.conversationId}/release`)
      }
      for (const id of v.ids) {
        await api.post(`/v1/escalations/${id}/resolve`, {
          resolutionNotes: v.note?.trim() || undefined,
          unpauseBot: v.reactivateBot,
        })
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: escalationKeys.all })
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      void qc.invalidateQueries({ queryKey: inboxKeys.all })
    },
    meta: { successMessage: 'Escalación marcada como resuelta' },
  })
}

/** Desde el chat de la Bandeja: resuelve lo que mantiene a ese cliente «escalado». */
export function ResolveChatDialog({
  leadId,
  conversationId,
  botPaused,
  open,
  onOpenChange,
}: {
  leadId: string
  conversationId: string
  botPaused: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const openOnes = useOpenEscalationsOfLead(leadId, open)
  const resolve = useResolveLeadEscalations()
  const ids = (openOnes.data ?? []).map((e) => e.id)
  return (
    <ResolveDialog
      open={open}
      onOpenChange={onOpenChange}
      botPaused={botPaused}
      hasConversation
      loading={resolve.isPending || openOnes.isPending}
      onSubmit={(v) =>
        resolve.mutate(
          { ids, conversationId, note: v.resolutionNotes, reactivateBot: v.reactivateBot },
          { onSuccess: () => onOpenChange(false) },
        )
      }
    />
  )
}
