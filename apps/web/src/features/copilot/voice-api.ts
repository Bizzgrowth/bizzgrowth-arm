import {
  type CopilotVoiceInput,
  type CopilotVoicePinInput,
  copilotVoicePinSchema,
  copilotVoiceSecretSchema,
  copilotVoiceStateSchema,
  copilotVoiceTestSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'

/*
 * «Llamadas de voz» del copiloto: `/v1/tenant/copilot/voice*` (solo `settings:manage`). El
 * secreto de las herramientas y el PIN llegan UNA vez en la respuesta: el panel los muestra en ese
 * momento y nunca los guarda en la caché de consultas.
 */

const URL = '/v1/tenant/copilot/voice'
const KEY = ['copilot', 'voice'] as const

export const copilotVoiceQuery = () =>
  queryOptions({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get(URL, { schema: copilotVoiceStateSchema, signal }),
    staleTime: 10_000,
  })

export function useSaveVoice() {
  const qc = useQueryClient()
  return useMutation({
    meta: { successMessage: 'Llamadas de voz guardadas: rigen desde la próxima llamada' },
    mutationFn: (input: CopilotVoiceInput) =>
      api.put(URL, input, { schema: copilotVoiceStateSchema }),
    onSuccess: (state) => qc.setQueryData(KEY, state),
  })
}

export function useTestVoice() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: () => api.post(`${URL}/test`, {}, { schema: copilotVoiceTestSchema }),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

export function useRotateToolSecret() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post(`${URL}/tool-secret`, {}, { schema: copilotVoiceSecretSchema }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

export function useSetVoicePin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (a: { memberId: string; input: CopilotVoicePinInput }) =>
      api.put(`${URL}/members/${a.memberId}/pin`, a.input, { schema: copilotVoicePinSchema }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

export function useClearVoicePin() {
  const qc = useQueryClient()
  return useMutation({
    meta: { successMessage: 'PIN quitado: esa persona ya no puede llamar' },
    mutationFn: (memberId: string) =>
      api.delete(`${URL}/members/${memberId}/pin`, { schema: copilotVoiceStateSchema }),
    onSuccess: (state) => qc.setQueryData(KEY, state),
  })
}
