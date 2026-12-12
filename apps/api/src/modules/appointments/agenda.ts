import {
  type AssistantConfig,
  colombianHolidays,
  type FreeSlot,
  SLOT_STEP_MINUTES,
  type SlotRejectionReason,
  type SpecialDate,
  type WeekSlot,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { PG, pgErrorOf } from '../../db/ops/pg-error'
import { readPublishedAssistantConfig } from '../assistant/runtime'
import * as repo from './agenda-repo'
import {
  type AdvisorAgenda,
  allFreeSlots,
  checkSlot,
  type DayWindow,
  type FoundSlot,
  nearestSlots,
  offerSlots,
  type SlotInput,
} from './availability'
import { addDaysYmd, isoInZone, localSlot, slotLabel } from './slot-time'

/*
 * AGENDA (ASISTENTE-CONFIGURABLE.md §7): arma la entrada de `availability.ts` con los datos
 * del tenant y los parámetros del nodo «Agendamiento» PUBLICADO (duración, margen, anticipación,
 * horizonte, cupos a ofrecer) y del nodo «Horario» (festivos). La usan el bot (`get-free-slots`,
 * `create-appointment`, `reschedule-appointment`) y el panel (`/v1/appointments/free-slots`,
 * reprogramar): una sola regla.
 *
 * Asesor de la visita [S, pregunta 2]: el indicado (o el contacto para visitas del inmueble)
 * FIJO; si no hay, cualquier asesor activo libre, prefiriendo el del lead y luego el de menos
 * visitas ese día. SIEMPRE hay asesor (sin equipo activo no hay cupos): así la EXCLUDE por
 * asesor cubre toda cita nueva (los NULL no chocan en la base).
 *
 * también el horario de visitas del inmueble (`visit_schedules`) y las fechas especiales de
 * la inmobiliaria (cerrados y aperturas). Todo se lee de la base en cada consulta: un cambio en el
 * panel cambia lo que ofrece el asistente en la siguiente pregunta (sin caché).
 */

export type SchedulingNode = AssistantConfig['nodes']['scheduling']

export interface AgendaRequest {
  tenantId: string
  propertyId: string | null
  leadId: string | null
  /** Asesor fijo pedido por quien agenda (si está activo). */
  advisorId?: string | null
  /** Al reprogramar: la propia cita no ocupa su cupo. */
  excludeAppointmentId?: string | null
  /** Asesor preferido si está libre (por defecto, el del lead). */
  preferredAdvisorId?: string | null
  /** Duración de ESTA cita (al reprogramar una creada con otra duración). */
  durationMinutes?: number
  /** cargar la ocupación al menos hasta aquí (cita del panel más allá del horizonte). */
  until?: Date
  now: Date
}

export interface Agenda {
  input: SlotInput
  scheduling: SchedulingNode
  requiresApproval: boolean
  ownerId: string | null
  timezone: string
  /** de dónde sale cada capa (vista «¿cuándo se pueden agendar visitas?»). */
  layers: {
    team: repo.TenantAgendaInfo['workingHours']
    property: repo.PropertyAgenda | null
    schedule: { id: string; name: string; slots: WeekSlot[] } | null
    /** Franjas PROPIAS de cada asesor candidato (sin entrada = horario del equipo). */
    advisorOwn: ReadonlyMap<string, DayWindow[]>
    special: SpecialDate[]
    holidays: ReadonlySet<string>
    holidaysClosed: boolean
  }
}

const DAY_MS = 86_400_000

function teamWindows(hours: repo.TenantAgendaInfo['workingHours']): DayWindow[] {
  return hours.days.map((d) => ({ dayOfWeek: d, start: hours.start, end: hours.end }))
}

function holidaysOf(info: repo.TenantAgendaInfo, holidaysClosed: boolean, now: Date) {
  const out = new Set<string>()
  if (!holidaysClosed || info.country.toUpperCase() !== 'CO') return out
  const year = Number(localSlot(now, info.timezone).ymd.slice(0, 4))
  for (const y of [year, year + 1]) for (const h of colombianHolidays(y)) out.add(h)
  return out
}

/** Carga la agenda (propietario ∩ asesores − ocupación) para un inmueble y/o lead. */
export async function loadAgenda(tx: Tx, req: AgendaRequest): Promise<Agenda> {
  const [info, published] = await Promise.all([
    repo.tenantAgendaInfo(tx, req.tenantId),
    readPublishedAssistantConfig(tx, req.tenantId),
  ])
  const { scheduling, hours } = published.config.nodes
  const property = req.propertyId ? await repo.propertyAgenda(tx, req.propertyId) : null
  const owner = property?.ownerId ? await repo.ownerWindows(tx, property.ownerId) : []
  const schedule = property?.visitScheduleId
    ? await repo.visitSchedule(tx, property.visitScheduleId)
    : null
  const today = localSlot(req.now, info.timezone).ymd
  const special = await repo.specialDates(
    tx,
    addDaysYmd(today, -1),
    addDaysYmd(today, scheduling.horizon_days + 2),
  )
  const holidays = holidaysOf(info, hours.holidays_closed, req.now)
  const closed = new Set(holidays)
  const specialOpen = new Map<string, { start: string; end: string }>()
  for (const d of special) {
    if (d.kind === 'closed') closed.add(d.date)
    else if (d.startTime && d.endTime)
      specialOpen.set(d.date, { start: d.startTime, end: d.endTime })
  }
  const staff = await repo.activeStaff(tx)
  const fixed = [req.advisorId, property?.contactForVisits].find(
    (id): id is string => Boolean(id) && staff.includes(id as string),
  )
  const preferred =
    req.preferredAdvisorId ?? (req.leadId ? await repo.leadAdvisor(tx, req.leadId) : null)
  const candidates = fixed
    ? [fixed]
    : [...staff].sort((a, b) => Number(b === preferred) - Number(a === preferred))
  const range = {
    from: new Date(req.now.getTime() - DAY_MS),
    to: new Date(
      Math.max(
        req.now.getTime() + (scheduling.horizon_days + 2) * DAY_MS,
        (req.until?.getTime() ?? 0) + DAY_MS,
      ),
    ),
    excludeAppointmentId: req.excludeAppointmentId ?? null,
  }
  const [windows, busy, propertyBusy] = await Promise.all([
    repo.advisorWindows(tx, candidates),
    repo.advisorBusy(tx, candidates, range),
    property ? repo.propertyBusy(tx, property.id, range) : Promise.resolve([]),
  ])
  const team = teamWindows(info.workingHours)
  const advisors: AdvisorAgenda[] = candidates.map((id) => {
    const b = busy.get(id) ?? { ranges: [], starts: [] }
    const visits = new Map<string, number>()
    for (const s of b.starts) {
      const ymd = localSlot(s, info.timezone).ymd
      visits.set(ymd, (visits.get(ymd) ?? 0) + 1)
    }
    return { id, windows: windows.get(id) ?? team, busy: b.ranges, visitsByDay: visits }
  })
  // sin equipo activo no hay cupos (antes la cita quedaba sin asesor y no chocaba con nada).
  return {
    input: {
      rules: {
        timezone: info.timezone,
        durationMinutes: req.durationMinutes ?? scheduling.duration_minutes,
        bufferMinutes: scheduling.buffer_minutes,
        minNoticeHours: scheduling.min_notice_hours,
        horizonDays: scheduling.horizon_days,
        stepMinutes: SLOT_STEP_MINUTES,
        closedDates: closed,
        specialOpen,
      },
      now: req.now,
      ownerWindows: owner,
      propertyWindows: schedule ? repo.slotsToWindows(schedule.slots) : [],
      propertyBusy,
      advisors,
      preferredAdvisorId: fixed ? null : preferred,
    },
    scheduling,
    requiresApproval: Boolean(property?.requiresApproval),
    ownerId: property?.ownerId ?? null,
    timezone: info.timezone,
    layers: {
      team: info.workingHours,
      property,
      schedule,
      advisorOwn: windows,
      special,
      holidays,
      holidaysClosed: hours.holidays_closed,
    },
  }
}

const MIN = 60_000

/**
 * asesor para una cita del PANEL a esa hora (el panel puede agendar fuera del horario
 * normal): el que daría la agenda si el cupo sirve; si no, el primer candidato sin citas ni
 * bloqueos que se crucen. null = nadie libre (→ 409 SLOT_TAKEN con alternativas).
 */
export function freeAdvisorAt(agenda: Agenda, at: Date): string | null {
  const check = checkSlot(agenda.input, at)
  if (check.ok && check.advisorId) return check.advisorId
  const { durationMinutes, bufferMinutes } = agenda.input.rules
  const start = at.getTime()
  const end = start + (durationMinutes + bufferMinutes) * MIN
  const free = agenda.input.advisors.find(
    (a) => a.id && !a.busy.some((b) => b.start < end && start < b.end),
  )
  return free?.id ?? null
}

export function toFreeSlot(s: FoundSlot, timezone: string): FreeSlot {
  return {
    start: isoInZone(s.start, timezone),
    end: isoInZone(s.end, timezone),
    label: slotLabel(s.start, timezone),
  }
}

/** Cupos para ofrecer: `slots_to_offer` por día, hasta `limit` (por defecto × 3). */
export function offeredSlots(agenda: Agenda, opts: { limit?: number; fromYmd?: string } = {}) {
  const perDay = agenda.scheduling.slots_to_offer
  const limit = opts.limit ?? perDay * 3
  return offerSlots(allFreeSlots(agenda.input, opts.fromYmd), limit, perDay).map((s) =>
    toFreeSlot(s, agenda.timezone),
  )
}

/** Alternativas cercanas a una hora rechazada (`slots_to_offer`). */
export function alternativesTo(agenda: Agenda, at: Date): FreeSlot[] {
  return nearestSlots(allFreeSlots(agenda.input), at, agenda.scheduling.slots_to_offer).map((s) =>
    toFreeSlot(s, agenda.timezone),
  )
}

export type SlotDecision =
  | { ok: true; advisorId: string | null }
  | { ok: false; reason: SlotRejectionReason; alternatives: FreeSlot[] }

/** ¿Sirve la hora pedida? Si no, por qué y alternativas recalculadas. */
export function decideSlot(agenda: Agenda, at: Date): SlotDecision {
  const check = checkSlot(agenda.input, at)
  if (check.ok) return check
  return { ok: false, reason: check.reason, alternatives: alternativesTo(agenda, at) }
}

const SLOT_CONSTRAINTS = new Set([
  'appointments_advisor_no_overlap',
  'appointments_property_no_overlap',
])

/** ¿El error es la restricción "un cupo, una cita" (otra solicitud tomó el cupo)? */
export function isSlotConflict(err: unknown): boolean {
  const pg = pgErrorOf(err)
  // El INSERT/UPDATE de la cita va en su propio savepoint: un 40P01 ahí es la carrera por el
  // mismo cupo (la otra solicitud lo tomó) y se responde igual que el 23P01.
  if (pg?.code === PG.deadlockDetected) return true
  if (!pg || pg.code !== PG.exclusionViolation) return false
  return !pg.constraint_name || SLOT_CONSTRAINTS.has(pg.constraint_name)
}

/** Mensaje en lenguaje simple de cada motivo (panel e IA). */
export const SLOT_REJECTION_MESSAGES: Record<SlotRejectionReason, string> = {
  slot_taken: 'Ese horario ya está ocupado',
  outside_availability: 'Ese horario está fuera de la agenda disponible para visitas',
  too_soon: 'Ese horario está demasiado cerca: se necesita más anticipación',
  beyond_horizon: 'Ese horario está más lejos de lo que permite la agenda',
  closed_day: 'Ese día no hay visitas (festivo o día cerrado de la inmobiliaria)',
}
