import {
  type AiFxRateInput,
  type AiImageRoutingInput,
  type AiModelPriceInput,
  type AiProvider,
  type AiRoutingInput,
  type AiSpendQueryInput,
  aiBalanceSchema,
  aiFxRateSchema,
  aiImageRoutingSchema,
  aiModelListSchema,
  aiModelPriceSchema,
  aiProviderKeyResultSchema,
  aiProviderStatusSchema,
  aiRoutingSchema,
  aiSpendSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * Datos de la sección «IA» de la consola de plataforma (`/platform/ai/*` F2-B). Las claves
 * nunca vuelven de la API: solo «sí/no» y sus últimos 4 caracteres.
 */

const keys = queryKeys.platform.ai
const P = '/platform/ai'

/** El saldo se refresca solo cada minuto mientras la página está abierta. */
export const BALANCE_REFRESH_MS = 60_000

export const aiProvidersQuery = queryOptions({
  queryKey: keys.providers(),
  queryFn: ({ signal }) =>
    api.get(`${P}/providers`, { schema: z.array(aiProviderStatusSchema), signal }),
  staleTime: 30_000,
})

export const aiModelsQuery = (provider: AiProvider, enabled: boolean) =>
  queryOptions({
    queryKey: keys.models(provider),
    queryFn: ({ signal }) =>
      api.get(`${P}/providers/${provider}/models`, { schema: aiModelListSchema, signal }),
    staleTime: 5 * 60_000,
    enabled,
    retry: false,
  })

export const aiBalanceQuery = (provider: AiProvider, enabled: boolean) =>
  queryOptions({
    queryKey: keys.balance(provider),
    queryFn: ({ signal }) =>
      api.get(`${P}/providers/${provider}/balance`, { schema: aiBalanceSchema, signal }),
    enabled,
    staleTime: 0,
    retry: false,
    refetchInterval: BALANCE_REFRESH_MS,
    refetchOnWindowFocus: true,
  })

export const aiRoutingQuery = queryOptions({
  queryKey: keys.routing(),
  queryFn: ({ signal }) => api.get(`${P}/routing`, { schema: aiRoutingSchema, signal }),
  staleTime: 30_000,
})

export const aiSpendQuery = (q: AiSpendQueryInput) => {
  const query = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined)) as Record<
    string,
    string
  >
  return queryOptions({
    queryKey: keys.spend(query),
    queryFn: ({ signal }) => api.get(`${P}/spend`, { query, schema: aiSpendSchema, signal }),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

function useInvalidateAi() {
  const qc = useQueryClient()
  return (provider?: AiProvider) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.providers() }),
      qc.invalidateQueries({ queryKey: keys.routing() }),
      // Los avisos del modelo de imágenes dependen de la clave de Gemini.
      qc.invalidateQueries({ queryKey: keys.imageRouting() }),
      ...(provider
        ? [
            qc.invalidateQueries({ queryKey: keys.models(provider) }),
            qc.invalidateQueries({ queryKey: keys.balance(provider) }),
          ]
        : []),
    ])
}

export function useSetProviderKey(provider: AiProvider) {
  const qc = useQueryClient()
  const invalidate = useInvalidateAi()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (apiKey: string) =>
      api.put(`${P}/providers/${provider}/key`, { apiKey }, { schema: aiProviderKeyResultSchema }),
    onSuccess: async (data) => {
      qc.setQueryData(keys.models(provider), data.models)
      await invalidate(provider)
    },
  })
}

export function useRemoveProviderKey(provider: AiProvider) {
  const qc = useQueryClient()
  const invalidate = useInvalidateAi()
  return useMutation({
    meta: { silentError: true, successMessage: 'Clave quitada' },
    mutationFn: () =>
      api.delete(`${P}/providers/${provider}/key`, { schema: aiProviderStatusSchema }),
    onSuccess: async () => {
      qc.removeQueries({ queryKey: keys.models(provider) })
      qc.removeQueries({ queryKey: keys.balance(provider) })
      await invalidate()
    },
  })
}

export function useToggleProvider(provider: AiProvider) {
  const invalidate = useInvalidateAi()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (enabled: boolean) =>
      api.patch(`${P}/providers/${provider}`, { enabled }, { schema: aiProviderStatusSchema }),
    onSuccess: () => invalidate(),
  })
}

export function useSaveRouting() {
  const qc = useQueryClient()
  const invalidate = useInvalidateAi()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: AiRoutingInput) =>
      api.put(`${P}/routing`, input, { schema: aiRoutingSchema }),
    onSuccess: async (data) => {
      qc.setQueryData(keys.routing(), data)
      await invalidate()
    },
  })
}

/** «Modelo para imágenes» (Gemini Image principal y respaldo), aparte de la cadena de texto. */
export const aiImageRoutingQuery = queryOptions({
  queryKey: keys.imageRouting(),
  queryFn: ({ signal }) => api.get(`${P}/image-routing`, { schema: aiImageRoutingSchema, signal }),
  staleTime: 30_000,
})

/** Guarda la cadena de imágenes: la API prueba cada modelo con una llamada real antes. */
export function useSaveImageRouting() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: AiImageRoutingInput) =>
      api.put(`${P}/image-routing`, input, { schema: aiImageRoutingSchema }),
    onSuccess: (data) => qc.setQueryData(keys.imageRouting(), data),
  })
}

export function useSavePrice() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true, successMessage: 'Precio guardado' },
    mutationFn: (input: AiModelPriceInput) =>
      api.put(`${P}/prices`, input, { schema: aiModelPriceSchema }),
    onSuccess: (_d, input) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: keys.models(input.provider) }),
        qc.invalidateQueries({ queryKey: keys.spendAll() }),
      ]),
  })
}

export const aiFxRateQuery = queryOptions({
  queryKey: keys.fxRate(),
  queryFn: ({ signal }) => api.get(`${P}/fx-rate`, { schema: aiFxRateSchema.nullable(), signal }),
  staleTime: 60_000,
})

export function useSaveFxRate() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true, successMessage: 'Tasa guardada' },
    mutationFn: (input: AiFxRateInput) =>
      api.put(`${P}/fx-rate`, input, { schema: aiFxRateSchema }),
    onSuccess: (data) => qc.setQueryData(keys.fxRate(), data),
  })
}
