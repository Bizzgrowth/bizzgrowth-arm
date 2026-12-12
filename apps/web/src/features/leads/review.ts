import {
  type LeadDetail,
  type LeadListItem,
  leadDetailSchema,
  leadListItemSchema,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { STALE_TIMES } from '@/lib/stale-times'
import { leadKeys } from './queries'

/*
 * Revisión humana de lo que el asistente y el portal no deciden solos.
 *  - Validar a mano un "Me interesa" del portal sin verificar (`POST /v1/leads/:id/verify`).
 *  - Confirmar o descartar el cierre (ganado/perdido) que sugirió el asistente.
 * Mismo permiso que editar el lead (`leads:write`); el lector solo ve los avisos.
 */

/** Pendientes de revisión para el aviso del listado (solo el total: `pageSize=1`). */
export const leadReviewCountsQuery = () =>
  queryOptions({
    queryKey: [...leadKeys.counts(), 'review'] as const,
    queryFn: async ({ signal }) => {
      const schema = paginatedSchema(leadListItemSchema)
      const [close, unverified] = await Promise.all([
        api.get('/v1/leads', {
          query: { closeSuggestion: 'pending', pageSize: 1 },
          schema,
          signal,
        }),
        api.get('/v1/leads', {
          query: { verification: 'unverified', pageSize: 1 },
          schema,
          signal,
        }),
      ])
      return { closeSuggestions: close.total, unverified: unverified.total }
    },
    staleTime: STALE_TIMES.leads,
  })

function useRefreshAfter() {
  const qc = useQueryClient()
  return (lead: LeadDetail) => {
    qc.setQueryData(leadKeys.detail(lead.id), lead)
    void qc.invalidateQueries({ queryKey: leadKeys.lists() })
    void qc.invalidateQueries({ queryKey: leadKeys.counts() })
  }
}

export function useVerifyLead() {
  const refresh = useRefreshAfter()
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/leads/${id}/verify`, {}, { schema: leadDetailSchema }),
    meta: { successMessage: 'Cliente validado: ya cuenta en las métricas' },
    onSuccess: refresh,
  })
}

export type CloseAction = 'confirm' | 'dismiss'

export function useResolveCloseSuggestion() {
  const qc = useQueryClient()
  const refresh = useRefreshAfter()
  return useMutation({
    mutationFn: ({
      lead,
      action,
    }: {
      lead: Pick<LeadListItem, 'id' | 'closeSuggestion'>
      action: CloseAction
    }) =>
      api.post(
        `/v1/leads/${lead.id}/close-suggestion/${action}`,
        { suggestionId: lead.closeSuggestion?.id },
        { schema: leadDetailSchema },
      ),
    onSuccess: refresh,
    // 409: el asistente dejó otra sugerencia o alguien ya la resolvió → se recarga el lead.
    onError: (_e, { lead }) => void qc.invalidateQueries({ queryKey: leadKeys.detail(lead.id) }),
  })
}
