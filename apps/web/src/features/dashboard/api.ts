import {
  type DashboardReportPeriod,
  dashboardReportsSchema,
  dashboardStatsSchema,
  escalationListItemSchema,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

/** Claves del dashboard (derivadas de `queryKeys.dashboard`). El chat IA vive en `features/assistant`. */
export const dashboardKeys = {
  all: queryKeys.dashboard.all,
  stats: () => queryKeys.dashboard.stats(),
  openEscalations: () => queryKeys.escalations.list({ widget: 'dashboard' }),
}

export const statsQueryOptions = () =>
  queryOptions({
    queryKey: dashboardKeys.stats(),
    queryFn: ({ signal }) =>
      api.get('/v1/dashboard/stats', { schema: dashboardStatsSchema, signal }),
    staleTime: STALE_TIMES.dashboard,
  })

export const openEscalationsQueryOptions = () =>
  queryOptions({
    queryKey: dashboardKeys.openEscalations(),
    queryFn: ({ signal }) =>
      api.get('/v1/escalations', {
        schema: paginatedSchema(escalationListItemSchema),
        query: { status: 'open,in_progress', sort: 'priority', order: 'desc', pageSize: 5 },
        signal,
      }),
    staleTime: STALE_TIMES.escalations,
  })

/** Reportes por asesor y período (lo que ve cada rol lo decide la API). */
export const reportsQueryOptions = (period: DashboardReportPeriod) =>
  queryOptions({
    queryKey: queryKeys.dashboard.reports(period),
    queryFn: ({ signal }) =>
      api.get('/v1/dashboard/reports', {
        query: { period },
        schema: dashboardReportsSchema,
        signal,
      }),
    staleTime: STALE_TIMES.dashboard,
    placeholderData: keepPreviousData,
  })
