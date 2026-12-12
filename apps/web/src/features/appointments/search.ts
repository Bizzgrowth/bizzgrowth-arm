import type { AppointmentStatus } from '@inmobiliaria/contracts'

/*
 * Parámetros de URL de /appointments. Validador sin Zod (corre en el bundle inicial):
 *   view=list|calendar · mode=month|week · date=YYYY-MM-DD (ancla del calendario)
 *   status=a,b · agent=me|unassigned|<uuid> · from/to=YYYY-MM-DD (lista) · page
 *   when=past|all (lista sin rango propio; sin `when` = próximas, desde hoy)
 */

const STATUSES: readonly AppointmentStatus[] = [
  'scheduled',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
  'pending_approval',
  'escalated',
]

export interface AppointmentSearch {
  view?: 'list' | 'calendar'
  mode?: 'month' | 'week'
  date?: string
  status?: AppointmentStatus[]
  agent?: string
  from?: string
  to?: string
  /** Lista sin rango propio: próximas (por defecto), anteriores (más reciente primero) o todas. */
  when?: AppointmentWhen
  page?: number
}

export type AppointmentWhen = 'past' | 'all'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ymd = (v: unknown) => (typeof v === 'string' && YMD.test(v) ? v : undefined)

function statuses(v: unknown): AppointmentStatus[] | undefined {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  const list = raw.filter((s): s is AppointmentStatus => STATUSES.includes(s as AppointmentStatus))
  return list.length ? [...new Set(list)] : undefined
}

export function validateAppointmentSearch(raw: Record<string, unknown>): AppointmentSearch {
  const page = Number(raw.page)
  const agent = raw.agent
  return {
    view: raw.view === 'calendar' ? 'calendar' : undefined,
    mode: raw.mode === 'week' ? 'week' : undefined,
    date: ymd(raw.date),
    status: statuses(raw.status),
    agent:
      agent === 'me' || agent === 'unassigned' || (typeof agent === 'string' && UUID.test(agent))
        ? agent
        : undefined,
    from: ymd(raw.from),
    to: ymd(raw.to),
    when: raw.when === 'past' || raw.when === 'all' ? raw.when : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  }
}

/** Parámetros de alta (`/appointments/new?leadId=…&propertyId=…`). */
export interface NewAppointmentSearch {
  leadId?: string
  propertyId?: string
  date?: string
}

export function validateNewAppointmentSearch(raw: Record<string, unknown>): NewAppointmentSearch {
  const id = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : undefined)
  return { leadId: id(raw.leadId), propertyId: id(raw.propertyId), date: ymd(raw.date) }
}

export const APPOINTMENT_PAGE_SIZE = 20
