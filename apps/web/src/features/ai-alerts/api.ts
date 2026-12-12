import {
  type AiAlertTargetInput,
  type AiAlertTargetUpdate,
  aiAlertGroupsSchema,
  aiAlertsConfigSchema,
  aiAlertTargetSchema,
  aiAlertTestResultSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'

/*
 * Destinos de los avisos «la IA no pudo responder». La misma interfaz sirve a la
 * consola de plataforma (`/platform/ai/alerts`, superadministrador) y a Configuración ›
 * Notificaciones de cada inmobiliaria (`/tenant/ai-alerts`, su admin).
 */

export type AlertScope = 'platform' | 'tenant'
const BASE: Record<AlertScope, string> = {
  platform: '/platform/ai/alerts',
  tenant: '/v1/tenant/ai-alerts',
}
const key = (scope: AlertScope) => ['ai-alerts', scope] as const

export const alertsQuery = (scope: AlertScope) =>
  queryOptions({
    queryKey: key(scope),
    queryFn: ({ signal }) => api.get(BASE[scope], { schema: aiAlertsConfigSchema, signal }),
    staleTime: 10_000,
  })

export const groupsQuery = (enabled: boolean) =>
  queryOptions({
    queryKey: ['ai-alerts', 'tenant', 'groups'] as const,
    queryFn: ({ signal }) =>
      api.get('/v1/tenant/ai-alerts/groups', { schema: aiAlertGroupsSchema, signal }),
    enabled,
    staleTime: 60_000,
    retry: false,
  })

function useRefresh(scope: AlertScope) {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: key(scope) })
}

export function useCreateTarget(scope: AlertScope) {
  const refresh = useRefresh(scope)
  return useMutation({
    meta: { silentError: true, successMessage: 'Destino agregado' },
    mutationFn: (input: AiAlertTargetInput) =>
      api.post(`${BASE[scope]}/targets`, input, { schema: aiAlertTargetSchema }),
    onSuccess: refresh,
  })
}

export function useUpdateTarget(scope: AlertScope) {
  const refresh = useRefresh(scope)
  return useMutation({
    meta: { silentError: true },
    mutationFn: ({ id, ...patch }: AiAlertTargetUpdate & { id: string }) =>
      api.patch(`${BASE[scope]}/targets/${id}`, patch, { schema: aiAlertTargetSchema }),
    onSuccess: refresh,
  })
}

export function useDeleteTarget(scope: AlertScope) {
  const refresh = useRefresh(scope)
  return useMutation({
    meta: { silentError: true, successMessage: 'Destino borrado' },
    mutationFn: (id: string) =>
      api.delete(`${BASE[scope]}/targets/${id}`, {
        schema: z.object({ id: z.string(), deleted: z.literal(true) }),
      }),
    onSuccess: refresh,
  })
}

export function useTestTarget(scope: AlertScope) {
  return useMutation({
    meta: { silentError: true },
    mutationFn: ({ id, tenantId }: { id: string; tenantId?: string | null }) =>
      api.post(
        `${BASE[scope]}/targets/${id}/test`,
        scope === 'platform' ? { tenantId: tenantId ?? null } : {},
        { schema: aiAlertTestResultSchema },
      ),
  })
}

export function useSaveWindow() {
  const refresh = useRefresh('platform')
  return useMutation({
    meta: { silentError: true, successMessage: 'Tiempo entre avisos guardado' },
    mutationFn: (windowMinutes: number) =>
      api.patch(BASE.platform, { windowMinutes }, { schema: aiAlertsConfigSchema }),
    onSuccess: refresh,
  })
}
