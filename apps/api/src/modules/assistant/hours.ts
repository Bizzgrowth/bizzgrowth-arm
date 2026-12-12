import { colombianHolidays, type WorkingHours } from '@inmobiliaria/contracts'
import { localParts, safeTimezone } from '../appointments/rules'

/*
 * Horario del equipo para el nodo Horario de atención (ASISTENTE-CONFIGURABLE.md §5.2, N2): la
 * API calcula si AHORA hay atención humana y qué días de los próximos 14 están cerrados (días no
 * laborales del horario de Configuración › General y, si el nodo lo pide, festivos de Colombia),
 * en la zona horaria de la inmobiliaria. Python no duplica festivos: recibe las fechas.
 * Función pura (sin BD): la usa `compileRuntime` en cada turno.
 */

export const CLOSED_DATES_HORIZON_DAYS = 14

const DAY_MS = 86_400_000

const addDays = (ymd: string, days: number): string => {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) + days * DAY_MS)
    .toISOString()
    .slice(0, 10)
}

const dayOfWeek = (ymd: string): number => new Date(`${ymd}T12:00:00Z`).getUTCDay()

export interface TeamHoursInput {
  workingHours: WorkingHours
  timezone: string
  /** País de la inmobiliaria (ISO 3166-1): los festivos son los de Colombia. */
  country: string
  holidaysClosed: boolean
}

export interface TeamHours {
  team_hours: { start: string; end: string; days: number[]; timezone: string }
  closed_dates: string[]
  open_now: boolean
}

export function teamHours(input: TeamHoursInput, now: Date): TeamHours {
  const timezone = safeTimezone(input.timezone)
  const { start, end, days } = input.workingHours
  const local = localParts(now, timezone)
  const holidays = new Set<string>()
  if (input.holidaysClosed && input.country.toUpperCase() === 'CO') {
    const year = Number(local.ymd.slice(0, 4))
    for (const y of [year, year + 1]) for (const h of colombianHolidays(y)) holidays.add(h)
  }
  const isClosed = (ymd: string) => !days.includes(dayOfWeek(ymd)) || holidays.has(ymd)
  const closed: string[] = []
  for (let i = 0; i < CLOSED_DATES_HORIZON_DAYS; i++) {
    const ymd = addDays(local.ymd, i)
    if (isClosed(ymd)) closed.push(ymd)
  }
  return {
    team_hours: { start, end, days: [...days].sort((a, b) => a - b), timezone },
    closed_dates: closed,
    open_now: !isClosed(local.ymd) && local.hhmm >= start && local.hhmm < end,
  }
}
