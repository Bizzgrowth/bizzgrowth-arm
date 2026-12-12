import {
  appointmentItemSchema,
  appointmentRemindersSchema,
  leadListItemSchema,
  ownerAvailabilitySummarySchema,
  PROPERTY_NOTICE_APPOINTMENT_STATUSES,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'
import { todayYmd, zonedToIso } from './datetime'
import { APPOINTMENT_PAGE_SIZE, type AppointmentSearch } from './search'
import { OPEN_STATUSES } from './status'

const listSchema = paginatedSchema(appointmentItemSchema)
const calendarSchema = z.object({ items: z.array(appointmentItemSchema) })

export const appointmentKeys = {
  ...queryKeys.appointments,
  calendars: () => [...queryKeys.appointments.all, 'calendar'] as const,
  calendar: (range: { from: string; to: string; assignedTo?: string; status?: string }) =>
    [...queryKeys.appointments.all, 'calendar', range] as const,
  ownerAvailability: (propertyId: string) =>
    [...queryKeys.appointments.all, 'owner-availability', propertyId] as const,
  propertyUnavailable: (propertyId: string) =>
    [...queryKeys.appointments.all, 'property-unavailable', propertyId] as const,
  leadOptions: (search: string) => [...queryKeys.leads.lists(), { search, picker: true }] as const,
}

/** URL → query de `GET /v1/appointments`. */
export type AppointmentApiQuery = {
  page: number
  pageSize: number
  status?: string
  assignedTo?: string
  dateFrom?: string
  dateTo?: string
  sort: 'scheduledAt'
  order: 'asc' | 'desc'
}

export function toAppointmentApiQuery(
  s: AppointmentSearch,
  today = todayYmd(),
): AppointmentApiQuery {
  const base: Omit<AppointmentApiQuery, 'order'> = {
    page: s.page ?? 1,
    pageSize: APPOINTMENT_PAGE_SIZE,
    status: s.status?.join(','),
    assignedTo: s.agent,
    sort: 'scheduledAt',
  }
  // Un rango elegido a mano manda; si no, `when` (por defecto: las próximas, desde hoy).
  if (s.from || s.to) {
    return {
      ...base,
      dateFrom: s.from ? zonedToIso(s.from, '00:00') : undefined,
      dateTo: s.to ? zonedToIso(s.to, '23:59') : undefined,
      order: 'asc',
    }
  }
  const startOfToday = zonedToIso(today, '00:00')
  if (s.when === 'past') return { ...base, dateTo: startOfToday, order: 'desc' }
  if (s.when === 'all') return { ...base, order: 'asc' }
  return { ...base, dateFrom: startOfToday, order: 'asc' }
}

export const appointmentListQuery = (search: AppointmentSearch) => {
  const query = toAppointmentApiQuery(search)
  return queryOptions({
    queryKey: appointmentKeys.list(query),
    queryFn: ({ signal }) => api.get('/v1/appointments', { query, schema: listSchema, signal }),
    staleTime: STALE_TIMES.appointments,
    placeholderData: keepPreviousData,
  })
}

/**
 * Cuántas visitas de días anteriores siguen sin resultado (agendadas o confirmadas): el aviso de
 * la lista. Misma consulta que «Anteriores» filtrada por esos estados (el conteo coincide).
 */
export const appointmentPendingOutcomeQuery = () => {
  const query = toAppointmentApiQuery({ when: 'past', status: [...OPEN_STATUSES] })
  return queryOptions({
    queryKey: appointmentKeys.list({ ...query, pageSize: 1, pendingOutcome: true }),
    queryFn: ({ signal }) =>
      api.get('/v1/appointments', { query: { ...query, pageSize: 1 }, schema: listSchema, signal }),
    staleTime: STALE_TIMES.appointments,
    select: (d) => d.total,
  })
}

export const appointmentCalendarQuery = (range: {
  from: string
  to: string
  assignedTo?: string
  status?: string
}) =>
  queryOptions({
    queryKey: appointmentKeys.calendar(range),
    queryFn: ({ signal }) =>
      api.get('/v1/appointments/calendar', { query: range, schema: calendarSchema, signal }),
    staleTime: STALE_TIMES.appointments,
    placeholderData: keepPreviousData,
    select: (d) => d.items,
  })

export const appointmentDetailQuery = (id: string) =>
  queryOptions({
    queryKey: appointmentKeys.detail(id),
    queryFn: ({ signal }) =>
      api.get(`/v1/appointments/${id}`, { schema: appointmentItemSchema, signal }),
    staleTime: STALE_TIMES.appointments,
  })

/** Plan de recordatorios de la cita (se refresca con cualquier cambio de citas). */
export const appointmentRemindersQuery = (id: string) =>
  queryOptions({
    queryKey: [...appointmentKeys.detail(id), 'reminders'] as const,
    queryFn: ({ signal }) =>
      api.get(`/v1/appointments/${id}/reminders`, { schema: appointmentRemindersSchema, signal }),
    staleTime: STALE_TIMES.appointments,
  })

/**
 * citas futuras y abiertas de una propiedad que ya no está activa (para el aviso de la
 * ficha). `dateFrom` = ahora, calculado al consultar (no forma parte de la clave).
 */
export const propertyUnavailableAppointmentsQuery = (propertyId: string, enabled = true) =>
  queryOptions({
    queryKey: appointmentKeys.propertyUnavailable(propertyId),
    queryFn: ({ signal }) =>
      api.get('/v1/appointments', {
        query: {
          propertyId,
          status: PROPERTY_NOTICE_APPOINTMENT_STATUSES.join(','),
          dateFrom: new Date().toISOString(),
          pageSize: 100,
          sort: 'scheduledAt',
          order: 'asc',
        },
        schema: listSchema,
        signal,
      }),
    staleTime: STALE_TIMES.appointments,
    enabled,
    select: (page) => page.items.filter((a) => a.propertyUnavailable),
  })

/** Disponibilidad del propietario de una propiedad (para agendar). */
export const ownerAvailabilityQuery = (propertyId: string) =>
  queryOptions({
    queryKey: appointmentKeys.ownerAvailability(propertyId),
    queryFn: ({ signal }) =>
      api.get(`/v1/properties/${propertyId}/owner-availability`, {
        schema: ownerAvailabilitySummarySchema,
        signal,
      }),
    staleTime: STALE_TIMES.owners,
  })

/** Leads para el selector del formulario (búsqueda en servidor). */
export function useLeadOptions(search: string, enabled = true) {
  // Espera al escribir: `useDeferredValue` hacía una petición por tecla.
  const deferred = useDebouncedValue(search.trim())
  const query = { search: deferred || undefined, pageSize: 20 }
  return useQuery({
    queryKey: appointmentKeys.leadOptions(deferred),
    queryFn: ({ signal }) =>
      api.get('/v1/leads', {
        query,
        schema: paginatedSchema(leadListItemSchema),
        signal,
      }),
    staleTime: STALE_TIMES.leads,
    placeholderData: keepPreviousData,
    enabled,
    select: (page) => page.items,
  })
}
