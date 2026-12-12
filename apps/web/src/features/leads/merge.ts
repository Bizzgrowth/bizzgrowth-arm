import {
  type LeadMergeInput,
  leadListItemSchema,
  leadMergeHistoryItemSchema,
  leadMergePreviewSchema,
  leadMergeResultSchema,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { leadKeys } from './queries'

/*
 * Fusión manual de clientes entre canales: búsqueda del otro lead, vista previa (lo que
 * se mueve) y unión confirmada. Solo administradores (`leads:delete`), igual que la API.
 */

export const mergeKeys = {
  candidates: (leadId: string, q: string) => [...leadKeys.detail(leadId), 'merge-candidates', q],
  preview: (targetId: string, sourceId: string) =>
    [...leadKeys.detail(targetId), 'merge-preview', sourceId] as const,
  history: (leadId: string) => [...leadKeys.detail(leadId), 'merges'] as const,
}

const candidatesSchema = paginatedSchema(leadListItemSchema)

/** Otros leads del tenant que coinciden con la búsqueda (sin el actual). */
export const mergeCandidatesQuery = (leadId: string, q: string) =>
  queryOptions({
    queryKey: mergeKeys.candidates(leadId, q),
    queryFn: ({ signal }) =>
      api.get('/v1/leads', {
        query: { search: q || undefined, pageSize: 8, sort: 'lastContactAt', order: 'desc' },
        schema: candidatesSchema,
        signal,
      }),
    select: (page) => page.items.filter((l) => l.id !== leadId),
    staleTime: 15_000,
    // Sin parpadeo al escribir: se ve la lista anterior hasta que llega la nueva.
    placeholderData: keepPreviousData,
  })

/** Vista previa (no escribe nada). */
export const mergePreviewQuery = (targetId: string, sourceId: string) =>
  queryOptions({
    queryKey: mergeKeys.preview(targetId, sourceId),
    queryFn: ({ signal }) =>
      api.post(
        `/v1/leads/${targetId}/merge/preview`,
        { sourceLeadId: sourceId },
        { schema: leadMergePreviewSchema, signal },
      ),
    staleTime: 0,
  })

export const leadMergesQuery = (leadId: string) =>
  queryOptions({
    queryKey: mergeKeys.history(leadId),
    queryFn: ({ signal }) =>
      api.get(`/v1/leads/${leadId}/merges`, {
        schema: z.object({ items: z.array(leadMergeHistoryItemSchema) }),
        signal,
      }),
    select: (d) => d.items,
  })

export function useMergeLeads() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ targetId, ...input }: LeadMergeInput & { targetId: string }) =>
      api.post(`/v1/leads/${targetId}/merge`, input, { schema: leadMergeResultSchema }),
    meta: { successMessage: 'Clientes unidos: historial, memoria, citas y escalaciones juntos' },
    onSuccess: (r) => {
      qc.removeQueries({ queryKey: leadKeys.detail(r.mergedLeadId) })
      // La vista previa ya no aplica (el otro cliente dejó de existir): refrescarla mientras el
      // diálogo se cierra daría un 404, así que no se invalida (se descarta al cerrarlo).
      void qc.invalidateQueries({
        queryKey: leadKeys.detail(r.leadId),
        predicate: (q) => !q.queryKey.includes('merge-preview'),
      })
      void qc.invalidateQueries({ queryKey: leadKeys.conversations(r.leadId) })
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
      void qc.invalidateQueries({ queryKey: leadKeys.counts() })
      void qc.invalidateQueries({ queryKey: leadKeys.appointments(r.leadId) })
    },
  })
}
