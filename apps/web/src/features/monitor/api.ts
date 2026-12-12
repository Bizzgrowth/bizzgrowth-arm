import {
  healthSchema,
  type MONITOR_STEP_STATUSES,
  type MONITOR_STEPS,
  processLogSchema,
  testRunSchema,
  toolHealthSchema,
  whatsappChannelSchema,
} from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import {
  label,
  MONITOR_STEP_LABELS,
  MONITOR_STEP_STATUS_LABELS,
  monitorStepLabel,
} from '@/lib/labels'
import { queryKeys } from '@/lib/query-keys'

export type MonitorStep = (typeof MONITOR_STEPS)[number]
export type MonitorStepStatus = (typeof MONITOR_STEP_STATUSES)[number]

export interface ProcessLogFilters {
  phone?: string
  step?: MonitorStep
  status?: MonitorStepStatus
  /** ISO 8601 */
  from?: string
  to?: string
}

const REFRESH_MS = 10_000
const interval = (auto: boolean) => (auto ? REFRESH_MS : false)

export const toolHealthQuery = (auto: boolean) =>
  queryOptions({
    queryKey: queryKeys.monitor.list({ resource: 'tool-health' }),
    queryFn: ({ signal }) =>
      api.get('/v1/monitor/tool-health', { schema: toolHealthSchema, signal }),
    refetchInterval: interval(auto),
  })

export const apiHealthQuery = (auto: boolean) =>
  queryOptions({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => api.get('/health', { schema: healthSchema, signal }),
    refetchInterval: interval(auto),
    retry: false,
  })

export const channelsQuery = (auto: boolean) =>
  queryOptions({
    queryKey: queryKeys.monitor.list({ resource: 'whatsapp-channels' }),
    queryFn: ({ signal }) =>
      api.get('/v1/whatsapp/channels', {
        schema: z.object({ items: z.array(whatsappChannelSchema) }),
        signal,
      }),
    select: (d) => d.items,
    refetchInterval: interval(auto),
  })

export const processLogsQuery = (filters: ProcessLogFilters, auto: boolean) =>
  queryOptions({
    queryKey: queryKeys.monitor.list({ resource: 'process-logs', ...filters }),
    queryFn: ({ signal }) =>
      api.get('/v1/monitor/process-logs', {
        schema: z.object({ items: z.array(processLogSchema) }),
        query: { ...filters, limit: 200 },
        signal,
      }),
    select: (d) => d.items,
    refetchInterval: interval(auto),
    placeholderData: (prev) => prev,
  })

export const testRunsQuery = (auto: boolean) =>
  queryOptions({
    queryKey: queryKeys.monitor.list({ resource: 'test-runs' }),
    queryFn: ({ signal }) =>
      api.get('/v1/monitor/test-runs', {
        schema: z.object({ items: z.array(testRunSchema) }),
        query: { limit: 20 },
        signal,
      }),
    select: (d) => d.items,
    refetchInterval: interval(auto),
  })

/** Alias de la fuente única (`@/lib/labels`). */
export const STEP_LABELS = MONITOR_STEP_LABELS
export const STEP_STATUS_LABELS = MONITOR_STEP_STATUS_LABELS

export const stepLabel = (step: string | null) => monitorStepLabel(step) || '—'

export const statusLabel = (status: string | null) => label(STEP_STATUS_LABELS, status) || '—'

export const statusVariant = (status: string | null) =>
  status === 'ok'
    ? 'success'
    : status === 'error'
      ? 'destructive'
      : status === 'blocked'
        ? 'warning'
        : 'secondary'
