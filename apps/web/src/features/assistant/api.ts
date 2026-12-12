import {
  type DashboardChatAnswer,
  dashboardChatAnswerSchema,
  dashboardChatMessageSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * Datos del asistente IA (chat text-to-SQL). La API no cambia: `POST /v1/dashboard/chat` y
 * `GET|DELETE /v1/dashboard/chat/history` (permiso `dashboard:chat`). Las claves viven en
 * `queryKeys.assistant`: invalidar el dashboard (escalaciones en vivo) no recarga el historial.
 */

const historySchema = z.object({ messages: z.array(dashboardChatMessageSchema) })

export const chatHistoryQueryOptions = () =>
  queryOptions({
    queryKey: queryKeys.assistant.history(),
    queryFn: ({ signal }) =>
      api.get('/v1/dashboard/chat/history', { schema: historySchema, signal }),
    staleTime: Number.POSITIVE_INFINITY,
  })

export function useSendChatMessage() {
  return useMutation({
    mutationFn: (message: string): Promise<DashboardChatAnswer> =>
      api.post('/v1/dashboard/chat', { message }, { schema: dashboardChatAnswerSchema }),
    // El chat muestra el error en línea (IA no configurada, límite por minuto…).
    meta: { silentError: true },
  })
}

export function useClearChatHistory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete('/v1/dashboard/chat/history'),
    onSuccess: () => qc.setQueryData(queryKeys.assistant.history(), { messages: [] }),
    // Sin toast de éxito: el hilo vacío ya lo muestra (y en móvil taparía el campo de texto).
  })
}
