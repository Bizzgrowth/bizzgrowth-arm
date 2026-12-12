import {
  type ExternalSyncProvider,
  type ExternalSyncStatus,
  externalSyncQueuedSchema,
  externalSyncSummarySchema,
  propertySyncStatusSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'

/*
 * Sincronización con Wasi y Notion (solo administradores, `integrations:manage`).
 * Mientras haya algo pendiente, las consultas se refrescan solas cada pocos segundos.
 */

export const externalSyncKeys = {
  all: ['external-sync'] as const,
  summary: (provider: ExternalSyncProvider) => ['external-sync', 'summary', provider] as const,
  property: (id: string) => ['external-sync', 'property', id] as const,
}

const POLL_MS = 4000

export const syncSummaryQuery = (provider: ExternalSyncProvider) =>
  queryOptions({
    queryKey: externalSyncKeys.summary(provider),
    queryFn: ({ signal }) =>
      api.get(`/v1/integrations/${provider}/sync`, { schema: externalSyncSummarySchema, signal }),
    refetchInterval: (q) => (q.state.data && q.state.data.counts.pending > 0 ? POLL_MS : false),
  })

export const propertySyncQuery = (id: string) =>
  queryOptions({
    queryKey: externalSyncKeys.property(id),
    queryFn: ({ signal }) =>
      api.get(`/v1/integrations/sync/properties/${id}`, {
        schema: propertySyncStatusSchema,
        signal,
      }),
    refetchInterval: (q) =>
      q.state.data?.items.some((i) => i.status === 'pending') ? POLL_MS : false,
  })

/** "Sincronizar ahora" de una propiedad. */
export function useSyncPropertyNow(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api.post(`/v1/integrations/sync/properties/${id}`, undefined, {
        schema: externalSyncQueuedSchema,
      }),
    meta: { successMessage: 'Sincronización en curso' },
    onSettled: () => qc.invalidateQueries({ queryKey: externalSyncKeys.property(id) }),
  })
}

/** "Publicar todo" en un proveedor. */
export function usePublishAll(provider: ExternalSyncProvider) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api.post(`/v1/integrations/${provider}/sync`, undefined, {
        schema: externalSyncQueuedSchema,
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: externalSyncKeys.all }),
  })
}

/** Texto del estado según el proveedor (Wasi publica; Notion registra). */
export function syncStatusLabel(
  provider: ExternalSyncProvider,
  status: ExternalSyncStatus | null,
): string {
  const wasi = provider === 'wasi'
  switch (status) {
    case 'synced':
      return wasi ? 'Publicada' : 'Registrada'
    case 'removed':
      return wasi ? 'Retirada' : 'Archivada'
    case 'pending':
      return 'Pendiente'
    case 'error':
      return 'Error'
    default:
      return wasi ? 'Sin publicar' : 'Sin registrar'
  }
}
