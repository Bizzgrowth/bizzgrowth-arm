import type {
  AppointmentChange,
  LeadHandledBy,
  LeadHandlerPerson,
  LeadStatusChange,
} from '@inmobiliaria/contracts'
import { formatRelative } from '@/features/properties/format'

/*
 * Textos de «Atendido por», «quién cambió el estado» y «quién agendó la cita» (Leads).
 * El agente es SIEMPRE «Empleado IA». Funciones puras (las prueba `activity-labels.test.ts`).
 */

export const AI_NAME = 'Empleado IA'

const firstName = (full: string) => full.trim().split(/\s+/)[0] || full

/** Persona del equipo para textos cortos (la de la app del proveedor no tiene usuario). */
const someone = (h: LeadHandledBy, short: boolean) =>
  h.lastHuman ? (short ? firstName(h.lastHuman.fullName) : h.lastHuman.fullName) : 'el equipo'

/** Chip de la tarjeta y la fila: «Atiende: Empleado IA», «Atiende: Ana», «Atienden: Empleado IA y Ana». */
export function handledByChip(h: LeadHandledBy): string {
  if (h.kind === 'ai') return `Atiende: ${AI_NAME}`
  if (h.kind === 'human') return `Atiende: ${someone(h, true)}`
  return `Atienden: ${AI_NAME} y ${someone(h, true)}`
}

const pct = (part: number, total: number) => Math.round((part / total) * 100)

/** Proporción y último: «Empleado IA 75 % · personas 25 % · último: Empleado IA». */
export function handledByDetail(h: LeadHandledBy): string {
  const total = h.aiReplies + h.humanReplies
  const last = h.last === 'ai' ? AI_NAME : h.last === 'human' ? someone(h, false) : null
  const parts =
    h.kind === 'mixed'
      ? [`${AI_NAME} ${pct(h.aiReplies, total)} %`, `personas ${pct(h.humanReplies, total)} %`]
      : [`${total} ${total === 1 ? 'respuesta' : 'respuestas'}`]
  return [...parts, ...(last && h.kind === 'mixed' ? [`último: ${last}`] : [])].join(' · ')
}

/** Nombres de quien atendió: «Empleado IA y Admin Demo», «Ana Asesora y Carlos Gómez». */
export function handledByNames(h: LeadHandledBy, people: LeadHandlerPerson[] = []): string {
  const humans = people.map((p) => p.user?.fullName ?? 'una persona desde la app')
  if (h.humanReplies > 0 && humans.length === 0) humans.push(someone(h, false))
  const names = [...(h.aiReplies > 0 ? [AI_NAME] : []), ...humans]
  if (names.length <= 1) return names[0] ?? AI_NAME
  return `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`
}

/** Tooltip completo del chip: nombres y proporción. */
export function handledByTitle(h: LeadHandledBy): string {
  return `Atendido por ${handledByNames(h)} (${handledByDetail(h)})`
}

/** «el Empleado IA», «Ana Asesora», «una integración (API)»… */
function changedBy(source: LeadStatusChange['source'], actor: LeadStatusChange['actor']): string {
  switch (source) {
    case 'assistant':
      return `el ${AI_NAME}`
    case 'staff':
      return actor?.fullName || 'una persona del equipo'
    case 'api':
      return actor ? `una integración (API de ${actor.fullName})` : 'una integración (API)'
    case 'portal':
      return 'el portal'
    default:
      return 'el sistema'
  }
}

/** «lo marcó el Empleado IA hace 2 horas» (línea corta junto al estado). */
export function statusChangeText(sc: LeadStatusChange, now = Date.now()): string {
  return `lo marcó ${changedBy(sc.source, sc.actor)} ${formatRelative(sc.at, now)}`
}

const CHANGE_VERB: Record<AppointmentChange['kind'], string> = {
  created: 'Agendada',
  rescheduled: 'Reprogramada',
  cancelled: 'Cancelada',
}

/** «Agendada por Empleado IA», «Reprogramada por Ana Asesora», «Cancelada por el propietario». */
export function appointmentChangeText(c: AppointmentChange): string {
  const who =
    c.source === 'assistant'
      ? AI_NAME
      : c.source === 'staff' || c.source === 'api'
        ? (c.actor?.fullName ?? 'el equipo')
        : c.source === 'owner'
          ? 'el propietario'
          : c.source === 'client'
            ? 'el cliente'
            : c.source === 'portal'
              ? 'el portal'
              : 'el sistema'
  return `${CHANGE_VERB[c.kind]} por ${who}`
}
