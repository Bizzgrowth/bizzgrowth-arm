import { type CopilotWebConfig, copilotWebStateSchema } from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'

/*
 * «Búsqueda en internet» del copiloto: `GET/PUT /v1/tenant/copilot/web` (solo
 * `settings:manage`): interruptor, tope diario de la inmobiliaria, uso de 24 h y si el servidor
 * tiene el buscador propio (`service`).
 */

const KEY = ['copilot', 'web'] as const

export const copilotWebQuery = () =>
  queryOptions({
    queryKey: KEY,
    queryFn: ({ signal }) =>
      api.get('/v1/tenant/copilot/web', { schema: copilotWebStateSchema, signal }),
    staleTime: 10_000,
  })

export function useSaveCopilotWeb() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (config: CopilotWebConfig) =>
      api.put('/v1/tenant/copilot/web', config, { schema: copilotWebStateSchema }),
    onSuccess: (state) => qc.setQueryData(KEY, state),
  })
}
