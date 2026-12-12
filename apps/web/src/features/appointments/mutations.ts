import {
  type AppointmentCreateInput,
  type AppointmentItem,
  type AppointmentUpdateInput,
  appointmentItemSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, isApiError } from '@/lib/api-client'
import { appointmentKeys } from './queries'
import { type AppointmentAction, nextStatus } from './status'

const toast = (kind: 'error' | 'success', message: string) =>
  void import('@/lib/toast').then(({ toast: t }) => t[kind](message))

export type ActionInput =
  | { action: 'confirm' }
  | { action: 'no_show' }
  | { action: 'complete'; notes?: string }
  | { action: 'cancel'; reason?: string; notify: boolean }
  | { action: 'approval'; decision: 'approve' | 'reject'; notes?: string }

const PATHS: Record<Exclude<AppointmentAction, 'edit'>, string> = {
  confirm: 'confirm',
  complete: 'complete',
  no_show: 'no-show',
  cancel: 'cancel',
  approval: 'approval',
}

const SUCCESS: Record<Exclude<AppointmentAction, 'edit'>, string> = {
  confirm: 'Cita confirmada',
  complete: 'Cita marcada como realizada',
  no_show: 'Se registró que el cliente no asistió',
  cancel: 'Cita cancelada',
  approval: 'Decisión del propietario registrada',
}

function bodyOf(input: ActionInput) {
  switch (input.action) {
    case 'complete':
      return { notes: input.notes || null }
    case 'cancel':
      return { reason: input.reason || null, notify: input.notify }
    case 'approval':
      return { decision: input.decision, notes: input.notes || null }
    default:
      return undefined
  }
}

/**
 * Cambio de estado (confirmar, completar, no asistió, cancelar, aprobación). Optimista sobre
 * el detalle y los listados en caché; si la API lo rechaza se revierte. Un 409 INVALID_STATE
 * (otro usuario cambió la cita) recarga los datos y lo explica.
 */
export function useAppointmentAction(id: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true },
    mutationFn: (input: ActionInput) =>
      api.post(`/v1/appointments/${id}/${PATHS[input.action]}`, bodyOf(input), {
        schema: appointmentItemSchema,
      }),
    onMutate: async (input) => {
      const status = nextStatus(
        input.action,
        input.action === 'approval' ? input.decision : undefined,
      )
      await qc.cancelQueries({ queryKey: appointmentKeys.all })
      const detail = qc.getQueryData<AppointmentItem>(appointmentKeys.detail(id))
      const lists = qc.getQueriesData<Paginated<AppointmentItem>>({
        queryKey: appointmentKeys.lists(),
      })
      if (detail) qc.setQueryData(appointmentKeys.detail(id), { ...detail, status })
      for (const [key, page] of lists) {
        if (!page) continue
        qc.setQueryData(key, {
          ...page,
          items: page.items.map((a) => (a.id === id ? { ...a, status } : a)),
        })
      }
      return { detail, lists }
    },
    onError: (error, _input, ctx) => {
      if (ctx?.detail) qc.setQueryData(appointmentKeys.detail(id), ctx.detail)
      for (const [key, page] of ctx?.lists ?? []) qc.setQueryData(key, page)
      if (isApiError(error) && error.code === 'INVALID_STATE') {
        toast('error', `${error.message}. Actualizamos la cita con su estado actual.`)
      } else {
        toast('error', error instanceof Error ? error.message : 'No se pudo actualizar la cita')
      }
    },
    onSuccess: (item, input) => {
      qc.setQueryData(appointmentKeys.detail(id), item)
      toast('success', SUCCESS[input.action])
    },
    onSettled: () => qc.invalidateQueries({ queryKey: appointmentKeys.all }),
  })
}

export function useCreateAppointment() {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true, successMessage: 'Cita agendada' },
    mutationFn: (input: AppointmentCreateInput) =>
      api.post('/v1/appointments', input, { schema: appointmentItemSchema }),
    onSuccess: (item) => {
      qc.setQueryData(appointmentKeys.detail(item.id), item)
      return qc.invalidateQueries({ queryKey: appointmentKeys.all })
    },
  })
}

export function useUpdateAppointment(id: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true, successMessage: 'Cita actualizada' },
    mutationFn: (input: AppointmentUpdateInput) =>
      api.patch(`/v1/appointments/${id}`, input, { schema: appointmentItemSchema }),
    onSuccess: (item) => {
      qc.setQueryData(appointmentKeys.detail(id), item)
      return qc.invalidateQueries({ queryKey: appointmentKeys.all })
    },
  })
}
