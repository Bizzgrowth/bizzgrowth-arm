import {
  ASSISTANT_DRAFT_CONFLICT,
  type AssistantNodeId,
  type AssistantRestoreInput,
  type AssistantSearchTestInput,
  type AssistantState,
  type AssistantTestChatInput,
  type AssistantVoiceConfig,
  assistantSearchTestResultSchema,
  assistantStateSchema,
  assistantTestChatResetResultSchema,
  assistantTestChatResultSchema,
  assistantUsageSchema,
  assistantVersionDetailSchema,
  assistantVersionSummarySchema,
  assistantVoiceStateSchema,
  paginatedSchema,
  voiceCatalogSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, isApiError } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * Módulo Asistente (ASISTENTE-CONFIGURABLE.md §13): `GET /v1/assistant` y sus escrituras.
 * Toda escritura lleva la revisión del borrador que se ve en pantalla (`expectedRevision`); si
 * otra persona guardó antes la API responde 409 `DRAFT_CONFLICT` y la pantalla ofrece recargar.
 * Cada escritura devuelve el estado completo: se deja tal cual en la caché (sin otra lectura).
 */

const BASE = '/v1/assistant'
const VERSIONS_PAGE_SIZE = 10

export const assistantStateQuery = queryOptions({
  queryKey: queryKeys.assistantConfig.state(),
  queryFn: ({ signal }) => api.get(BASE, { schema: assistantStateSchema, signal }),
})

export const assistantVersionsQuery = (page: number) =>
  queryOptions({
    queryKey: queryKeys.assistantConfig.versions(page),
    queryFn: ({ signal }) =>
      api.get(`${BASE}/versions`, {
        schema: paginatedSchema(assistantVersionSummarySchema),
        query: { page, pageSize: VERSIONS_PAGE_SIZE },
        signal,
      }),
    placeholderData: (prev) => prev,
  })

/** Detalle de una versión (configuración completa) y su diferencia contra `against`. */
export const assistantVersionQuery = (id: string, against?: string) =>
  queryOptions({
    queryKey: queryKeys.assistantConfig.version(id, against),
    queryFn: ({ signal }) =>
      api.get(`${BASE}/versions/${id}`, {
        schema: assistantVersionDetailSchema,
        query: { against },
        signal,
      }),
    // Las versiones son inmutables: nunca quedan viejas.
    staleTime: Number.POSITIVE_INFINITY,
  })

export const assistantUsageQuery = (months: number) =>
  queryOptions({
    queryKey: queryKeys.assistantConfig.usage(months),
    queryFn: ({ signal }) =>
      api.get(`${BASE}/usage`, { schema: assistantUsageSchema, query: { months }, signal }),
  })

/** ¿El error es el 409 de "otra persona guardó el borrador antes"? */
export function isDraftConflict(error: unknown): boolean {
  if (!isApiError(error) || error.status !== 409) return false
  const details = error.details as { reason?: unknown } | undefined
  return details?.reason === ASSISTANT_DRAFT_CONFLICT || error.code === ASSISTANT_DRAFT_CONFLICT
}

/** Escrituras del módulo: cada una deja el estado nuevo en la caché y refresca el historial. */
function useStateMutation<V>(fn: (vars: V) => Promise<AssistantState>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    meta: { silentError: true },
    onSuccess: (state) => {
      qc.setQueryData(queryKeys.assistantConfig.state(), state)
      void qc.invalidateQueries({ queryKey: [...queryKeys.assistantConfig.all, 'versions'] })
    },
  })
}

export interface SaveNodeVars {
  node: AssistantNodeId
  expectedRevision: number
  /** Solo los campos que cambiaron (la API no pisa lo que no se envía). */
  values: Record<string, unknown>
}

export const useSaveNode = () =>
  useStateMutation(({ node, ...body }: SaveNodeVars) =>
    api.patch(`${BASE}/draft/nodes/${node}`, body, { schema: assistantStateSchema }),
  )

export const useDiscardDraft = () =>
  useStateMutation((expectedRevision: number) =>
    api.post(`${BASE}/draft/discard`, { expectedRevision }, { schema: assistantStateSchema }),
  )

export const usePublish = () =>
  useStateMutation((body: { expectedRevision: number; note: string }) =>
    api.post(`${BASE}/publish`, body, { schema: assistantStateSchema }),
  )

export const useRestoreVersion = () =>
  useStateMutation(({ id, ...body }: AssistantRestoreInput & { id: string }) =>
    api.post(`${BASE}/versions/${id}/restore`, body, { schema: assistantStateSchema }),
  )

export const assistantVoiceQuery = queryOptions({
  queryKey: queryKeys.assistantConfig.voice(),
  queryFn: ({ signal }) => api.get(`${BASE}/voice`, { schema: assistantVoiceStateSchema, signal }),
})

export const voiceCatalogQuery = queryOptions({
  queryKey: queryKeys.assistantConfig.voiceCatalog(),
  queryFn: ({ signal }) => api.get(`${BASE}/voice/catalog`, { schema: voiceCatalogSchema, signal }),
  staleTime: 5 * 60_000,
  retry: false,
})

export const saveVoiceConfig = (config: AssistantVoiceConfig) =>
  api.put(`${BASE}/voice`, config, { schema: assistantVoiceStateSchema })

export const sendTestMessage = (input: AssistantTestChatInput) =>
  api.post(`${BASE}/test-chat`, input, { schema: assistantTestChatResultSchema })

export const resetTestChat = () =>
  api.post(`${BASE}/test-chat/reset`, {}, { schema: assistantTestChatResetResultSchema })

export const useSearchTest = () =>
  useMutation({
    mutationFn: (input: AssistantSearchTestInput) =>
      api.post(`${BASE}/knowledge/search-test`, input, {
        schema: assistantSearchTestResultSchema,
      }),
    meta: { silentError: true },
  })
