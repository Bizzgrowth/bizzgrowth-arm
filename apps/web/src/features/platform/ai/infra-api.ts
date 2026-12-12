import {
  type InfraAlertsSettingsInput,
  infraAlertsViewSchema,
  infraTestResultSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'

/*
 * Avisos del servidor (`/platform/infra/alerts`): umbrales, línea de WhatsApp, avisos
 * abiertos y último reporte de la vigilancia. Los destinos son los de «Avisos cuando la IA falla»
 * (`/platform/ai/alerts`) con el tema «Servidor».
 */

const KEY = ['platform', 'infra-alerts'] as const
const P = '/platform/infra/alerts'

export const infraAlertsQuery = queryOptions({
  queryKey: KEY,
  queryFn: ({ signal }) => api.get(P, { schema: infraAlertsViewSchema, signal }),
  staleTime: 15_000,
  // Los avisos abiertos y el último reporte se refrescan solos mientras la página está abierta.
  refetchInterval: 60_000,
})

export function useSaveInfraSettings() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true, successMessage: 'Avisos del servidor guardados' },
    mutationFn: (patch: InfraAlertsSettingsInput) =>
      api.patch(P, patch, { schema: infraAlertsViewSchema }),
    onSuccess: (view) => qc.setQueryData(KEY, view),
  })
}

export function useTestInfraAlert() {
  return useMutation({
    meta: { silentError: true },
    mutationFn: () => api.post(`${P}/test`, {}, { schema: infraTestResultSchema }),
  })
}
