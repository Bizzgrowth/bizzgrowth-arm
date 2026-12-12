import {
  demandReportSchema,
  type TeamReportSettings,
  teamReportPreviewSchema,
  teamReportsViewSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { STALE_TIMES } from '@/lib/stale-times'

/*
 * Avisos al equipo: configuración (Configuración › Notificaciones, solo el admin)
 * y demanda insatisfecha (tablero, todos los roles con `dashboard:read`).
 */

export type DemandDays = 7 | 30 | 90

export const teamReportsKeys = {
  settings: ['team-reports', 'settings'] as const,
  demand: (days: DemandDays) => ['dashboard', 'demand', days] as const,
}

export const teamReportsQuery = queryOptions({
  queryKey: teamReportsKeys.settings,
  queryFn: ({ signal }) =>
    api.get('/v1/team-reports/settings', { schema: teamReportsViewSchema, signal }),
  staleTime: 10_000,
})

export const demandQuery = (days: DemandDays) =>
  queryOptions({
    queryKey: teamReportsKeys.demand(days),
    queryFn: ({ signal }) =>
      api.get('/v1/team-reports/demand', { query: { days }, schema: demandReportSchema, signal }),
    staleTime: STALE_TIMES.dashboard,
    placeholderData: keepPreviousData,
  })

export function useSaveTeamReports() {
  const qc = useQueryClient()
  return useMutation({
    meta: { successMessage: 'Avisos al equipo guardados' },
    mutationFn: (settings: TeamReportSettings) =>
      api.put('/v1/team-reports/settings', settings, { schema: teamReportsViewSchema }),
    onSuccess: (view) => qc.setQueryData(teamReportsKeys.settings, view),
  })
}

/** Vista previa con lo que está en el formulario (aún sin guardar). */
export function usePreviewTeamReports() {
  return useMutation({
    meta: { silentError: true },
    mutationFn: (settings: TeamReportSettings) =>
      api.post('/v1/team-reports/preview', { settings }, { schema: teamReportPreviewSchema }),
  })
}
