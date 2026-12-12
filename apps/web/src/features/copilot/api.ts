import {
  type CopilotMemberInput,
  type CopilotMemberUpdate,
  copilotConfigSchema,
  copilotMemberSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'

/*
 * Personas autorizadas del copiloto del equipo (Configuración › Notificaciones, solo el
 * admin). `/v1/tenant/copilot*`.
 */

const BASE = '/v1/tenant/copilot'
const KEY = ['copilot', 'config'] as const

export const copilotQuery = () =>
  queryOptions({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get(BASE, { schema: copilotConfigSchema, signal }),
    staleTime: 10_000,
  })

function useRefresh() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: KEY })
}

export function useCreateMember() {
  const refresh = useRefresh()
  return useMutation({
    meta: { silentError: true, successMessage: 'Persona autorizada' },
    mutationFn: (input: CopilotMemberInput) =>
      api.post(`${BASE}/members`, input, { schema: copilotMemberSchema }),
    onSuccess: refresh,
  })
}

export function useUpdateMember() {
  const refresh = useRefresh()
  return useMutation({
    meta: { silentError: true },
    mutationFn: ({ id, ...patch }: CopilotMemberUpdate & { id: string }) =>
      api.patch(`${BASE}/members/${id}`, patch, { schema: copilotMemberSchema }),
    onSuccess: refresh,
  })
}

export function useDeleteMember() {
  const refresh = useRefresh()
  return useMutation({
    meta: { silentError: true, successMessage: 'Persona quitada de la lista' },
    mutationFn: (id: string) =>
      api.delete(`${BASE}/members/${id}`, {
        schema: z.object({ id: z.string(), deleted: z.literal(true) }),
      }),
    onSuccess: refresh,
  })
}
