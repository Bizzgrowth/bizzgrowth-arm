import { MutationCache, QueryClient } from '@tanstack/react-query'
import { isApiError } from './api-client'
import { STALE_TIMES } from './stale-times'

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** No mostrar el toast de error genérico (el formulario lo gestiona). */
      silentError?: boolean
      /** Mensaje de éxito a mostrar como toast. */
      successMessage?: string
    }
  }
}

/** No reintenta errores 4xx (no se arreglan solos); sí red y 5xx, máximo 2 veces. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false
  // Respuesta que no cumple el contrato: reintentar no la arregla; mostrar el error de inmediato.
  if (isApiError(error) && error.code === 'INVALID_RESPONSE') return false
  return failureCount < 2
}

// sonner se importa bajo demanda: no entra en el bundle inicial.
const notify = (kind: 'error' | 'success', message: string) =>
  void import('@/lib/toast').then(({ toast }) => toast[kind](message))

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_TIMES.default,
        retry: shouldRetry,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) => {
        if (mutation.meta?.silentError) return
        notify('error', error instanceof Error ? error.message : 'Ocurrió un error inesperado')
      },
      onSuccess: (_data, _vars, _ctx, mutation) => {
        if (mutation.meta?.successMessage) notify('success', mutation.meta.successMessage)
      },
    }),
  })
}

export const queryClient = createQueryClient()
