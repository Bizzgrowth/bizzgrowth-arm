import {
  deletedSchema,
  type LeadNote,
  type LeadNoteInput,
  leadNoteSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { leadKeys } from './queries'

/*
 * Notas del equipo con autor y fecha: `GET/POST /v1/leads/:id/notes` y
 * `DELETE /v1/leads/:id/notes/:noteId`. La API vuelve a validar cada permiso (escribir =
 * `leads:write`; borrar = su autor o un administrador).
 */

export const leadNotesKey = (leadId: string) => [...leadKeys.detail(leadId), 'notes'] as const

export const leadNotesQuery = (leadId: string) =>
  queryOptions({
    queryKey: leadNotesKey(leadId),
    queryFn: ({ signal }) =>
      api.get(`/v1/leads/${leadId}/notes`, {
        schema: z.object({ items: z.array(leadNoteSchema) }),
        signal,
      }),
    select: (d) => d.items,
    staleTime: 15_000,
  })

export function useAddLeadNote(leadId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: LeadNoteInput) =>
      api.post(`/v1/leads/${leadId}/notes`, input, { schema: leadNoteSchema }),
    meta: { successMessage: 'Nota agregada' },
    onSuccess: (note) =>
      qc.setQueryData<{ items: LeadNote[] }>(leadNotesKey(leadId), (d) => ({
        items: [note, ...(d?.items ?? [])],
      })),
    onSettled: () => void qc.invalidateQueries({ queryKey: leadNotesKey(leadId) }),
  })
}

export function useDeleteLeadNote(leadId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (noteId: string) =>
      api.delete(`/v1/leads/${leadId}/notes/${noteId}`, { schema: deletedSchema }),
    meta: { successMessage: 'Nota eliminada' },
    onSuccess: (_d, noteId) =>
      qc.setQueryData<{ items: LeadNote[] }>(leadNotesKey(leadId), (d) =>
        d ? { items: d.items.filter((n) => n.id !== noteId) } : d,
      ),
    onSettled: () => void qc.invalidateQueries({ queryKey: leadNotesKey(leadId) }),
  })
}
