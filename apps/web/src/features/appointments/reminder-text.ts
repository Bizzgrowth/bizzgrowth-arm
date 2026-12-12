import type { AppointmentReminder, AppointmentReminders } from '@inmobiliaria/contracts'
import { formatTime } from '@/features/properties/format'
import { addDays, formatDayMonth, todayYmd, zonedParts } from './datetime'

/*
 * Textos del plan de recordatorios de una cita (los calcula la API con el nodo publicado y
 * la franja de la Ley 2300; aquí solo se redactan). En la zona del tenant.
 */

/**
 * «hoy 6:00 p. m.», «mañana 7:00 a. m.» o «28 de nov, 4:00 p. m.». El último minuto de la franja
 * (p. ej. 2:59 p. m. del sábado) se dice «antes de las 3:00 p. m.», como se lo dice el Empleado IA.
 */
export function reminderWhen(iso: string, now = new Date()): string {
  const { date: day, time } = zonedParts(iso)
  const today = todayYmd(undefined, now)
  const label =
    day === today ? 'hoy' : day === addDays(today, 1) ? 'mañana' : `${formatDayMonth(day)},`
  const edge = time.endsWith(':59')
  const shown = edge ? new Date(Date.parse(iso) + 60_000).toISOString() : iso
  return `${label} ${edge ? 'antes de las ' : ''}${formatTime(shown)}`
}

const SKIPPED: Partial<Record<AppointmentReminder['status'], string>> = {
  too_close: 'Omitido: agendada muy cerca',
  overlap: 'Omitido: muy cerca del final',
  outside_hours: 'Omitido: fuera del horario permitido',
  missed: 'Omitido: no salió a tiempo (envío atrasado)',
  declined: 'Omitido: el cliente dijo que no asiste',
  reschedule: 'Omitido: el cliente pidió reprogramar',
  off: 'Apagado',
}

/** Valor de la fila: cuándo sale (o salió) o por qué no sale. */
export function reminderValue(r: AppointmentReminder, now = new Date()): string {
  const skipped = SKIPPED[r.status]
  if (skipped) return skipped
  if (!r.at) return '—'
  return r.status === 'sent' ? `Enviado ${reminderWhen(r.at, now)}` : reminderWhen(r.at, now)
}

/**
 * Resumen en una línea: «confirmación hoy 6:00 p. m. · final mañana 7:00 a. m.» o, en el caso
 * de agendar muy cerca, «primero omitido: agendada muy cerca · confirmación mañana 7:00 a. m.».
 */
export function remindersSummary(plan: AppointmentReminders, now = new Date()): string {
  const part = (r: AppointmentReminder, name: string) => {
    if (r.status === 'off') return null
    const who = r.confirmation ? 'confirmación' : name
    if (r.status === 'planned' || r.status === 'sent') {
      return r.at ? `${who} ${reminderWhen(r.at, now)}` : null
    }
    return `${name} omitido: ${(SKIPPED[r.status] ?? '').replace('Omitido: ', '')}`
  }
  const parts = [part(plan.first, 'primero'), part(plan.final, 'final')].filter((p): p is string =>
    Boolean(p),
  )
  return parts.length ? parts.join(' · ') : 'sin recordatorios automáticos'
}
