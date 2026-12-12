import {
  authEventSchema,
  authPublicConfigSchema,
  authSessionItemSchema,
  type SecuritySettingsUpdate,
  securityOverviewSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/** Configuración pública de autenticación (reto anti-bots, verificación de correo). */
export const authConfigQuery = queryOptions({
  queryKey: queryKeys.authConfig,
  queryFn: () => api.get('/auth/config', { schema: authPublicConfigSchema }),
  staleTime: 60 * 60_000,
  retry: 1,
})

export const securityOverviewQuery = queryOptions({
  queryKey: queryKeys.accountSecurity.overview(),
  queryFn: () => api.get('/auth/security', { schema: securityOverviewSchema }),
  staleTime: 0,
})

const sessionsSchema = z.object({ items: z.array(authSessionItemSchema) })
const eventsSchema = z.object({ items: z.array(authEventSchema) })

export function useAccountSessions() {
  return useQuery({
    queryKey: queryKeys.accountSecurity.sessions(),
    queryFn: () => api.get('/auth/security/sessions', { schema: sessionsSchema }),
    staleTime: 0,
  })
}

export function useAccountEvents() {
  return useQuery({
    queryKey: queryKeys.accountSecurity.events(),
    queryFn: () => api.get('/auth/security/events', { schema: eventsSchema }),
    staleTime: 0,
  })
}

export function useSecurityMutations() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.accountSecurity.all })
  const updateSettings = useMutation({
    mutationFn: (input: SecuritySettingsUpdate) =>
      api.patch('/auth/security', input, { schema: securityOverviewSchema }),
    onSuccess: (data) => qc.setQueryData(queryKeys.accountSecurity.overview(), data),
  })
  const revokeSession = useMutation({
    mutationFn: (id: string) => api.delete(`/auth/security/sessions/${id}`),
    onSuccess: refresh,
  })
  const revokeOthers = useMutation({
    mutationFn: () =>
      api.post('/auth/security/sessions/revoke-others', undefined, {
        schema: z.object({ revoked: z.number() }),
      }),
    onSuccess: refresh,
  })
  return { updateSettings, revokeSession, revokeOthers, refresh }
}
