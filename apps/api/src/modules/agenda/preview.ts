import type {
  AgendaDayStatus,
  AgendaPreview,
  AgendaPreviewQuery,
  SpecialDate,
  WeekSlot,
} from '@inmobiliaria/contracts'
import { and, eq, inArray } from 'drizzle-orm'
import { users } from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { loadAgenda } from '../appointments/agenda'
import * as agendaRepo from '../appointments/agenda-repo'
import type { DayWindow, SlotInput } from '../appointments/availability'
import { dayBreakdown } from '../appointments/day-breakdown'
import { addDaysYmd, localSlot, zonedDate } from '../appointments/slot-time'

/*
 * Vista «¿cuándo se pueden agendar visitas?» del panel (ASISTENTE-CONFIGURABLE.md §7.7):
 * el resultado COMBINADO (equipo, asesor, inmueble, propietario, fechas especiales, festivos y
 * reglas del nodo «Agendamiento») día por día, con la MISMA agenda que consulta el asistente
 * (`loadAgenda` + `availability.ts`): lo que aquí sale libre es lo que el asistente ofrecería.
 */

const toWeek = (w: DayWindow[]): WeekSlot[] =>
  w.map((x) => ({
    dayOfWeek: x.dayOfWeek,
    startTime: x.start.slice(0, 5),
    endTime: x.end.slice(0, 5),
  }))

function statusOf(
  ymd: string,
  special: SpecialDate | undefined,
  holidays: ReadonlySet<string>,
  day: ReturnType<typeof dayBreakdown>,
): AgendaDayStatus {
  if (special?.kind === 'closed') return 'closed_special'
  if (!special && holidays.has(ymd)) return 'closed_holiday'
  if (day.windows.length === 0) return 'no_hours'
  return day.free.length > 0 ? 'open' : 'full'
}

export function agendaPreview(scope: Scope, q: AgendaPreviewQuery): Promise<AgendaPreview> {
  return scope.db.read(async (tx) => {
    const tenantId = scope.auth.tenant.id
    if (q.propertyId && !(await agendaRepo.propertyAgenda(tx, q.propertyId))) {
      throw errors.notFound('Propiedad')
    }
    if (q.assignedTo && !(await agendaRepo.activeStaff(tx)).includes(q.assignedTo)) {
      throw errors.notFound('Asesor')
    }
    const now = new Date()
    const agenda = await loadAgenda(tx, {
      tenantId,
      propertyId: q.propertyId ?? null,
      leadId: null,
      advisorId: q.assignedTo ?? null,
      now,
    })
    const today = localSlot(now, agenda.timezone).ymd
    const from = q.dateFrom && q.dateFrom > today ? q.dateFrom : today
    const to = addDaysYmd(from, q.days - 1)
    // Las fechas especiales del rango pedido (puede pasar del horizonte que cargó la agenda).
    const special = await agendaRepo.specialDates(tx, from, to)
    const byDate = new Map(special.map((d) => [d.date, d]))
    const closed = new Set(agenda.input.rules.closedDates)
    const specialOpen = new Map(agenda.input.rules.specialOpen)
    for (const d of special) {
      if (d.kind === 'closed') closed.add(d.date)
      else if (d.startTime && d.endTime)
        specialOpen.set(d.date, { start: d.startTime, end: d.endTime })
    }
    const input: SlotInput = {
      ...agenda.input,
      rules: { ...agenda.input.rules, closedDates: closed, specialOpen },
    }

    const days: AgendaPreview['days'] = []
    for (let ymd = from; ymd <= to; ymd = addDaysYmd(ymd, 1)) {
      const day = dayBreakdown(input, ymd)
      days.push({
        date: ymd,
        dayOfWeek: localSlot(zonedDate(ymd, 12 * 60, agenda.timezone), agenda.timezone).dayOfWeek,
        status: statusOf(ymd, byDate.get(ymd), agenda.layers.holidays, day),
        holiday: agenda.layers.holidays.has(ymd),
        special: byDate.get(ymd) ?? null,
        ...day,
      })
    }

    const ids = agenda.input.advisors.map((a) => a.id).filter((id): id is string => Boolean(id))
    const names = ids.length
      ? await tx
          .select({ id: users.id, name: users.fullName })
          .from(users)
          .where(and(inArray(users.id, ids), eq(users.tenantId, tenantId)))
      : []
    const nameOf = new Map(names.map((n) => [n.id, n.name]))
    const { layers, scheduling } = agenda
    return {
      timezone: agenda.timezone,
      schedulingEnabled: scheduling.enabled,
      durationMinutes: input.rules.durationMinutes,
      bufferMinutes: input.rules.bufferMinutes,
      minNoticeHours: input.rules.minNoticeHours,
      horizonDays: input.rules.horizonDays,
      holidaysClosed: layers.holidaysClosed,
      layers: {
        team: { days: layers.team.days, start: layers.team.start, end: layers.team.end },
        advisors: agenda.input.advisors.flatMap((a) =>
          a.id
            ? [
                {
                  id: a.id,
                  name: nameOf.get(a.id) ?? 'Asesor',
                  usesTeamHours: !layers.advisorOwn.has(a.id),
                  slots: toWeek(a.windows),
                },
              ]
            : [],
        ),
        property: layers.property
          ? {
              id: layers.property.id,
              title: layers.property.title,
              schedule: layers.schedule,
            }
          : null,
        owner: layers.property?.ownerId
          ? {
              name: layers.property.ownerName ?? 'Propietario',
              slots: toWeek(agenda.input.ownerWindows),
            }
          : null,
      },
      days,
    }
  })
}
