import { type AppointmentStatus, DAY_LABELS, DEFAULT_TIMEZONE } from '@inmobiliaria/contracts'

/*
 * Reglas puras de citas (sin BD): zona horaria, franjas del propietario y máquina de estados.
 */

/** Zona IANA válida o la de por defecto (America/Bogota). */
export function safeTimezone(tz: unknown): string {
  if (typeof tz !== 'string' || !tz) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('es-CO', { timeZone: tz })
    return tz
  } catch {
    return DEFAULT_TIMEZONE
  }
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Día de la semana (0=domingo), hora `HH:MM` y fecha `YYYY-MM-DD` de un instante en `tz`. */
export function localParts(
  date: Date,
  tz: string,
): { dayOfWeek: number; hhmm: string; ymd: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? ''
  return {
    dayOfWeek: WEEKDAYS[get('weekday')] ?? 0,
    hhmm: `${get('hour')}:${get('minute')}`,
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
  }
}

export interface SlotRow {
  dayOfWeek: number
  startTime: string
  endTime: string
}

/**
 * ¿La hora de inicio cae en alguna franja del propietario? (inicio ≤ hora < fin, en la zona
 * horaria del tenant — v1 tomaba el offset del texto recibido y fallaba con fechas en UTC).
 */
export function isWithinAvailability(date: Date, tz: string, slots: SlotRow[]): boolean {
  const { dayOfWeek, hhmm } = localParts(date, tz)
  return slots.some(
    (s) =>
      s.dayOfWeek === dayOfWeek && hhmm >= s.startTime.slice(0, 5) && hhmm < s.endTime.slice(0, 5),
  )
}

/** Franjas legibles (`availableSlotSchema`), ordenadas por día y hora. */
export function formatSlots(slots: SlotRow[]) {
  return [...slots]
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime))
    .map((s) => ({
      day: DAY_LABELS[s.dayOfWeek] ?? `Día ${s.dayOfWeek}`,
      dayOfWeek: s.dayOfWeek,
      start: s.startTime.slice(0, 5),
      end: s.endTime.slice(0, 5),
    }))
}

export type AppointmentAction =
  | 'update'
  | 'confirm'
  | 'complete'
  | 'no_show'
  | 'cancel'
  | 'escalate'
  | 'approval'

/** Estados desde los que se permite cada acción. */
export const APPOINTMENT_TRANSITIONS: Record<AppointmentAction, readonly AppointmentStatus[]> = {
  update: ['scheduled', 'confirmed', 'pending_approval', 'escalated'],
  confirm: ['scheduled', 'pending_approval', 'escalated'],
  complete: ['scheduled', 'confirmed'],
  no_show: ['scheduled', 'confirmed'],
  cancel: ['scheduled', 'confirmed', 'pending_approval', 'escalated'],
  escalate: ['scheduled', 'confirmed', 'pending_approval'],
  approval: ['pending_approval'],
}

const LABEL: Record<AppointmentStatus, string> = {
  scheduled: 'agendada',
  confirmed: 'confirmada',
  completed: 'realizada',
  cancelled: 'cancelada',
  no_show: 'marcada como no asistió',
  pending_approval: 'pendiente de aprobación',
  escalated: 'escalada',
}

const VERB: Record<AppointmentAction, string> = {
  update: 'modificar',
  confirm: 'confirmar',
  complete: 'marcar como realizada',
  no_show: 'marcar como no asistió',
  cancel: 'cancelar',
  escalate: 'escalar',
  approval: 'registrar la decisión del propietario de',
}

/** null si la acción es válida; si no, el mensaje del 409 INVALID_STATE. */
export function appointmentTransitionError(
  action: AppointmentAction,
  status: string,
): string | null {
  if ((APPOINTMENT_TRANSITIONS[action] as readonly string[]).includes(status)) return null
  const label = LABEL[status as AppointmentStatus] ?? status
  return `No se puede ${VERB[action]} una cita ${label}`
}

/** Agrega una línea a las notas (v1 las sobrescribía al completar). */
export function appendNote(
  existing: string | null,
  line: string | null | undefined,
): string | null {
  if (!line) return existing
  return existing ? `${existing}\n${line}` : line
}
