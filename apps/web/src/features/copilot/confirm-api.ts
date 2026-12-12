import { type CopilotConfirmConfig, copilotConfirmStateSchema } from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'

/*
 * «Confirmar con emojis» del copiloto: `GET/PUT /v1/tenant/copilot/confirm` (solo
 * `settings:manage`). Rige al instante: el copiloto lo lee en cada reacción y en cada mensaje.
 */

const URL = '/v1/tenant/copilot/confirm'
const KEY = ['copilot', 'confirm'] as const

export const copilotConfirmQuery = () =>
  queryOptions({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get(URL, { schema: copilotConfirmStateSchema, signal }),
    staleTime: 10_000,
  })

export function useSaveCopilotConfirm() {
  const qc = useQueryClient()
  return useMutation({
    meta: { successMessage: 'Emojis de confirmación guardados: rigen desde el próximo mensaje' },
    mutationFn: (config: CopilotConfirmConfig) =>
      api.put(URL, config, { schema: copilotConfirmStateSchema }),
    onSuccess: (state) => qc.setQueryData(KEY, state),
  })
}
