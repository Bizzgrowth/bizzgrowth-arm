import {
  type AppointmentUnseen,
  type AppointmentUnseenItem,
  appointmentSeenResultSchema,
  appointmentUnseenSchema,
} from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * Citas «nuevas» de quien está en el panel (contador de «Citas» en el menú lateral) y su
 * marca «visto hasta» en el servidor (por usuario, no en el navegador). La clave cuelga de
 * `appointments.all`: cualquier refresco de citas también refresca el contador.
 */

export const appointmentUnseenKey = [...queryKeys.appointments.all, 'unseen'] as const

export const appointmentUnseenQuery = (enabled: boolean) =>
  queryOptions({
    queryKey: appointmentUnseenKey,
    queryFn: ({ signal }) =>
      api.get('/v1/appointments/unseen', { schema: appointmentUnseenSchema, signal }),
    staleTime: 30_000,
    enabled,
  })

export const EMPTY_UNSEEN: AppointmentUnseen = { count: 0, latestAt: null, items: [] }

export function markAppointmentsSeen(upTo: string) {
  return api.post('/v1/appointments/seen', { upTo }, { schema: appointmentSeenResultSchema })
}

const SOURCE_LABEL: Record<Exclude<AppointmentUnseenItem['source'], 'staff'>, string> = {
  assistant: 'Empleado IA',
  portal: 'Portal',
  api: 'Integración (API)',
  owner: 'Propietario',
  client: 'Cliente',
  system: 'Sistema',
}

/** Quién hizo el cambio: «Empleado IA», «Portal» o el nombre de la persona del equipo. */
export function changeAuthor(item: Pick<AppointmentUnseenItem, 'source' | 'actor'>): string {
  if (item.source === 'staff') return item.actor?.fullName || 'Tu equipo'
  return SOURCE_LABEL[item.source]
}

const KIND_LABEL: Record<AppointmentUnseenItem['kind'], string> = {
  created: 'Nueva',
  rescheduled: 'Reprogramada',
  cancelled: 'Cancelada',
}

export const changeLabel = (item: AppointmentUnseenItem) => KIND_LABEL[item.kind]

/** Aviso al crearse una cita estando en otra pantalla (se agrupa si se repite). */
export function createdToastText(item: AppointmentUnseenItem): string {
  switch (item.source) {
    case 'assistant':
      return 'Nueva cita agendada por el Empleado IA'
    case 'portal':
      return 'Nueva cita desde el portal'
    case 'api':
      return 'Nueva cita desde una integración'
    case 'staff':
      return `Nueva cita agendada por ${changeAuthor(item)}`
    default:
      return 'Nueva cita agendada'
  }
}

export function unseenPhrase(n: number): string {
  const label = n >= 99 ? 'Más de 99' : String(n)
  return `${label} ${n === 1 ? 'cita nueva' : 'citas nuevas'}`
}
