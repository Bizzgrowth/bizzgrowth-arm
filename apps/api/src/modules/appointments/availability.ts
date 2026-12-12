import type { SlotRejectionReason } from '@inmobiliaria/contracts'
import { addDaysYmd, localSlot, minutesOf, zonedDate } from './slot-time'

/*
 * CUPOS LIBRES (ASISTENTE-CONFIGURABLE.md §7.1) — función pura, sin BD.
 *
 * Un cupo que empieza en `s` sirve si:
 *  1. s ≥ ahora + anticipación mínima y s ≤ ahora + horizonte;
 *  2. el día local no está cerrado: festivo (nodo Horario `holidays_closed`, Colombia) o fecha
 *     especial cerrada de la inmobiliaria, salvo que ese día haya una APERTURA especial;
 *  3. la visita [s, s + duración) cabe entera en una franja del propietario de ese día de la
 *     semana (si el propietario tiene franjas, SIEMPRE restringen [S, pregunta 3]);
 *  4. cabe en el horario de visitas del inmueble (si tiene; p. ej. la sala de ventas);
 *  5. cabe en una franja de AL MENOS un asesor candidato (sus franjas o, sin franjas, el horario
 *     del equipo) y ese asesor no tiene ocupado [s, s + duración + margen) (citas activas con su
 *     propio margen y bloqueos);
 *  6. el inmueble no tiene otra visita que se cruce con [s, s + duración).
 * Un día con APERTURA especial usa SU franja en lugar del horario del equipo, del de cada
 * asesor y del del inmueble (y abre aunque sea festivo); propietario y bloqueos siguen mandando.
 * Es la MISMA regla que aplica la base (EXCLUDE de 0326): lo que aquí sale libre, la base lo
 * acepta salvo que otra solicitud lo haya tomado entre medias (→ `slot_taken` con alternativas).
 */

export interface DayWindow {
  dayOfWeek: number
  /** `HH:MM` (o `HH:MM:SS`, como viene de la base). */
  start: string
  end: string
}

export interface BusyRange {
  start: number
  end: number
}

export interface AdvisorAgenda {
  /** null = sin asesor (inmobiliaria sin equipo activo): solo cuentan franjas e inmueble. */
  id: string | null
  windows: DayWindow[]
  busy: BusyRange[]
  /** Visitas activas por día local (`AAAA-MM-DD`), para repartir carga. */
  visitsByDay: ReadonlyMap<string, number>
}

export interface SlotRules {
  timezone: string
  durationMinutes: number
  bufferMinutes: number
  minNoticeHours: number
  horizonDays: number
  stepMinutes: number
  /** Días cerrados (festivos y fechas especiales cerradas), `AAAA-MM-DD` locales. */
  closedDates: ReadonlySet<string>
  /** aperturas especiales (`AAAA-MM-DD` → franja `HH:MM`), p. ej. un domingo de feria. */
  specialOpen: ReadonlyMap<string, { start: string; end: string }>
}

export interface SlotInput {
  rules: SlotRules
  now: Date
  ownerWindows: DayWindow[]
  /** horario de visitas del inmueble (vacío = sin restricción propia). */
  propertyWindows: DayWindow[]
  propertyBusy: BusyRange[]
  /** Candidatos en orden de preferencia (el primero = el del lead, si aplica). */
  advisors: AdvisorAgenda[]
  /** Asesor preferido si está libre (el del lead). */
  preferredAdvisorId?: string | null
}

export interface FoundSlot {
  start: Date
  end: Date
  /** Día local (`AAAA-MM-DD`) del cupo. */
  ymd: string
  advisorId: string | null
}

export type SlotCheck =
  | { ok: true; advisorId: string | null }
  | { ok: false; reason: SlotRejectionReason }

const MIN = 60_000
const HOUR = 60 * MIN
const DAY_MINUTES = 24 * 60

const overlaps = (a: BusyRange, b: BusyRange) => a.start < b.end && b.start < a.end

function fits(windows: DayWindow[], dayOfWeek: number, from: number, to: number): boolean {
  return windows.some(
    (w) => w.dayOfWeek === dayOfWeek && from >= minutesOf(w.start) && to <= minutesOf(w.end),
  )
}

export type ScheduleCheck =
  | { ok: true; ymd: string; advisors: AdvisorAgenda[] }
  | { ok: false; reason: SlotRejectionReason }

/**
 * Solo el HORARIO (reglas 2–5 sin la ocupación): día abierto y la visita cabe en todas las capas.
 * Devuelve los asesores en horario. Lo usan `checkSlot` y la vista del panel (`day-breakdown.ts`).
 */
export function checkSchedule(input: SlotInput, at: Date): ScheduleCheck {
  const { rules } = input
  const local = localSlot(at, rules.timezone)
  const special = rules.specialOpen.get(local.ymd)
  if (!special && rules.closedDates.has(local.ymd)) return { ok: false, reason: 'closed_day' }
  const from = local.minute
  const to = from + rules.durationMinutes
  const outside = { ok: false as const, reason: 'outside_availability' as const }
  if (to > DAY_MINUTES) return outside
  if (special && (from < minutesOf(special.start) || to > minutesOf(special.end))) return outside
  if (input.ownerWindows.length > 0 && !fits(input.ownerWindows, local.dayOfWeek, from, to)) {
    return outside
  }
  if (
    !special &&
    input.propertyWindows.length > 0 &&
    !fits(input.propertyWindows, local.dayOfWeek, from, to)
  ) {
    return outside
  }
  const advisors = special
    ? input.advisors
    : input.advisors.filter((a) => fits(a.windows, local.dayOfWeek, from, to))
  if (advisors.length === 0) return outside
  return { ok: true, ymd: local.ymd, advisors }
}

/** ¿Sirve el cupo que empieza en `at`? Si sirve, qué asesor lo toma. */
export function checkSlot(input: SlotInput, at: Date): SlotCheck {
  const { rules, now } = input
  const t = at.getTime()
  if (t < now.getTime() + rules.minNoticeHours * HOUR) return { ok: false, reason: 'too_soon' }
  if (t > now.getTime() + rules.horizonDays * 24 * HOUR) {
    return { ok: false, reason: 'beyond_horizon' }
  }
  const schedule = checkSchedule(input, at)
  if (!schedule.ok) return schedule
  const inHours = schedule.advisors
  const local = { ymd: schedule.ymd }
  const visit = { start: t, end: t + rules.durationMinutes * MIN }
  if (input.propertyBusy.some((b) => overlaps(b, visit))) return { ok: false, reason: 'slot_taken' }
  const need = { start: t, end: visit.end + rules.bufferMinutes * MIN }
  const free = inHours.filter((a) => !a.busy.some((b) => overlaps(b, need)))
  if (free.length === 0) return { ok: false, reason: 'slot_taken' }
  return { ok: true, advisorId: pickAdvisor(free, local.ymd, input.preferredAdvisorId ?? null) }
}

/** El del lead si está libre; si no, el de menos visitas ese día (empate: el orden dado). */
function pickAdvisor(free: AdvisorAgenda[], ymd: string, preferred: string | null) {
  if (preferred && free.some((a) => a.id === preferred)) return preferred
  let best = free[0]
  for (const a of free) {
    if ((a.visitsByDay.get(ymd) ?? 0) < (best?.visitsByDay.get(ymd) ?? 0)) best = a
  }
  return best?.id ?? null
}

/** Todos los cupos libres del horizonte, en orden (paso fijo desde la medianoche local). */
export function allFreeSlots(input: SlotInput, fromYmd?: string): FoundSlot[] {
  const { rules, now } = input
  const today = localSlot(now, rules.timezone).ymd
  const first = fromYmd && fromYmd > today ? fromYmd : today
  const out: FoundSlot[] = []
  const last = addDaysYmd(today, rules.horizonDays)
  for (let ymd = first; ymd <= last; ymd = addDaysYmd(ymd, 1)) {
    if (rules.closedDates.has(ymd) && !rules.specialOpen.has(ymd)) continue
    for (let m = 0; m + rules.durationMinutes <= DAY_MINUTES; m += rules.stepMinutes) {
      const start = zonedDate(ymd, m, rules.timezone)
      const check = checkSlot(input, start)
      if (check.ok) {
        out.push({
          start,
          end: new Date(start.getTime() + rules.durationMinutes * MIN),
          ymd,
          advisorId: check.advisorId,
        })
      }
    }
  }
  return out
}

/**
 * Cupos para OFRECER: repartidos en días distintos (hasta `perDay` por día, espaciados dentro
 * del día) hasta `limit`. Diseño: `slots_to_offer` × 3 en varios días.
 */
export function offerSlots(slots: FoundSlot[], limit: number, perDay: number): FoundSlot[] {
  const byDay = new Map<string, FoundSlot[]>()
  for (const s of slots) {
    const list = byDay.get(s.ymd) ?? []
    list.push(s)
    byDay.set(s.ymd, list)
  }
  const out: FoundSlot[] = []
  for (const list of byDay.values()) {
    const take = Math.min(perDay, list.length)
    for (let i = 0; i < take && out.length < limit; i++) {
      const idx = take === 1 ? 0 : Math.round((i * (list.length - 1)) / (take - 1))
      const slot = list[idx]
      if (slot) out.push(slot)
    }
    if (out.length >= limit) break
  }
  return out
}

/** Alternativas a una hora rechazada: los cupos libres más cercanos a ella (máx. `count`). */
export function nearestSlots(slots: FoundSlot[], at: Date, count: number): FoundSlot[] {
  const t = at.getTime()
  return [...slots]
    .sort((a, b) => Math.abs(a.start.getTime() - t) - Math.abs(b.start.getTime() - t))
    .slice(0, count)
    .sort((a, b) => a.start.getTime() - b.start.getTime())
}
