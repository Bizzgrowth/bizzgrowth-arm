import {
  type AdvisorAvailabilityInput,
  type AdvisorBlockInput,
  type AgendaPreviewQuery,
  advisorAvailabilitySchema,
  advisorBlockSchema,
  agendaPreviewSchema,
  deletedSchema,
  type PropertyVisitScheduleInput,
  propertyVisitScheduleSchema,
  type SpecialDateInput,
  specialDateSchema,
  type VisitScheduleInput,
  visitScheduleSchema,
} from '@inmobiliaria/contracts'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

/*
 * Agenda configurable: lo que el asistente puede ofrecer se edita aquí y aplica al
 * instante (la API lo lee en cada consulta). Tras cada cambio se invalida TODA la agenda (vista
 * combinada incluida) y las citas, para que el panel muestre lo mismo que ofrece el asistente.
 */

export const agendaKeys = queryKeys.agenda

const items = <S extends z.ZodType>(s: S) => z.object({ items: z.array(s) })

export const visitSchedulesQuery = queryOptions({
  queryKey: agendaKeys.list({ kind: 'visit-schedules' }),
  queryFn: ({ signal }) =>
    api.get('/v1/agenda/visit-schedules', { schema: items(visitScheduleSchema), signal }),
  staleTime: STALE_TIMES.agenda,
  select: (r) => r.items,
})

export const specialDatesQuery = queryOptions({
  queryKey: agendaKeys.list({ kind: 'special-dates' }),
  queryFn: ({ signal }) =>
    api.get('/v1/agenda/special-dates', { schema: items(specialDateSchema), signal }),
  staleTime: STALE_TIMES.agenda,
  select: (r) => r.items,
})

/** Horario del asesor: el propio (`me`) por el perfil; el de otro por Equipo (admin). */
export const advisorAvailabilityQuery = (userId: string | 'me') =>
  queryOptions({
    queryKey: agendaKeys.detail(`advisor:${userId}`),
    queryFn: ({ signal }) =>
      api.get(userId === 'me' ? '/v1/profile/availability' : `/v1/team/${userId}/availability`, {
        schema: advisorAvailabilitySchema,
        signal,
      }),
    staleTime: STALE_TIMES.agenda,
  })

export const agendaPreviewQuery = (q: Partial<AgendaPreviewQuery>) =>
  queryOptions({
    queryKey: agendaKeys.list({ kind: 'preview', ...q }),
    queryFn: ({ signal }) =>
      api.get('/v1/agenda/preview', { query: q, schema: agendaPreviewSchema, signal }),
    staleTime: STALE_TIMES.agenda,
  })

function useAgendaMutation<I, R>(fn: (input: I) => Promise<R>, successMessage: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    meta: { successMessage },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agendaKeys.all })
      void qc.invalidateQueries({ queryKey: queryKeys.appointments.all })
    },
  })
}

export const useSaveVisitSchedule = () =>
  useAgendaMutation(
    ({ id, input }: { id: string | null; input: VisitScheduleInput }) =>
      id
        ? api.put(`/v1/agenda/visit-schedules/${id}`, input, { schema: visitScheduleSchema })
        : api.post('/v1/agenda/visit-schedules', input, { schema: visitScheduleSchema }),
    'Horario de visitas guardado',
  )

export const useDeleteVisitSchedule = () =>
  useAgendaMutation(
    (id: string) => api.delete(`/v1/agenda/visit-schedules/${id}`, { schema: deletedSchema }),
    'Horario de visitas eliminado',
  )

export const useSetPropertyVisitSchedule = (propertyId: string) =>
  useAgendaMutation(
    (input: PropertyVisitScheduleInput) =>
      api.put(`/v1/properties/${propertyId}/visit-schedule`, input, {
        schema: propertyVisitScheduleSchema,
      }),
    'Horario de visitas de la propiedad actualizado',
  )

export const useSaveSpecialDate = () =>
  useAgendaMutation(
    ({ date, input }: { date: string; input: SpecialDateInput }) =>
      api.put(`/v1/agenda/special-dates/${date}`, input, { schema: specialDateSchema }),
    'Fecha especial guardada',
  )

export const useDeleteSpecialDate = () =>
  useAgendaMutation(
    (date: string) => api.delete(`/v1/agenda/special-dates/${date}`, { schema: deletedSchema }),
    'Fecha especial eliminada',
  )

export const useSaveAdvisorAvailability = (userId: string | 'me') =>
  useAgendaMutation(
    (input: AdvisorAvailabilityInput) =>
      api.put(
        userId === 'me' ? '/v1/profile/availability' : `/v1/team/${userId}/availability`,
        input,
        { schema: advisorAvailabilitySchema },
      ),
    'Horario del asesor guardado',
  )

export const useAddAdvisorBlock = (userId: string | 'me') =>
  useAgendaMutation(
    (input: AdvisorBlockInput) =>
      api.post(userId === 'me' ? '/v1/profile/blocks' : `/v1/team/${userId}/blocks`, input, {
        schema: advisorBlockSchema,
      }),
    'Bloqueo agregado',
  )

export const useDeleteAdvisorBlock = (userId: string | 'me') =>
  useAgendaMutation(
    (blockId: string) =>
      api.delete(
        userId === 'me' ? `/v1/profile/blocks/${blockId}` : `/v1/team/${userId}/blocks/${blockId}`,
        { schema: deletedSchema },
      ),
    'Bloqueo eliminado',
  )
