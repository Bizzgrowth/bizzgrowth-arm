import type {
  Deleted,
  SpecialDate,
  SpecialDateInput,
  SpecialDatesQuery,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { agendaSpecialDates } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import * as agendaRepo from '../appointments/agenda-repo'
import { addDaysYmd, localSlot } from '../appointments/slot-time'

/*
 * Fechas especiales de la inmobiliaria (ASISTENTE-CONFIGURABLE.md §7.5): días CERRADOS
 * (24 y 31 de diciembre) y APERTURAS especiales con horario (un domingo de feria). Una por fecha
 * (PUT = crear o reemplazar). Las ve todo el equipo; las edita el admin (`settings:manage`, RLS
 * `admins` de 0331). La agenda las lee en cada consulta: aplican al instante.
 */

async function todayOf(scope: Scope): Promise<string> {
  const info = await scope.db.read((tx) => agendaRepo.tenantAgendaInfo(tx, scope.auth.tenant.id))
  return localSlot(new Date(), info.timezone).ymd
}

export async function listSpecialDates(
  scope: Scope,
  q: SpecialDatesQuery,
): Promise<{ items: SpecialDate[] }> {
  const from = q.from ?? (await todayOf(scope))
  const to = q.to ?? addDaysYmd(from, 366)
  return {
    items: await scope.db.read((tx) =>
      agendaRepo.specialDates(tx, from, to, { includeInactive: true }),
    ),
  }
}

export async function putSpecialDate(
  scope: Scope,
  date: string,
  input: SpecialDateInput,
): Promise<SpecialDate> {
  if (date < (await todayOf(scope))) {
    const message = 'La fecha ya pasó'
    throw errors.validation(message, [{ path: ['date'], message }])
  }
  const open = input.kind === 'open'
  const values = {
    kind: input.kind,
    startTime: open ? (input.startTime ?? null) : null,
    endTime: open ? (input.endTime ?? null) : null,
    note: input.note ?? null,
    isActive: input.isActive,
  }
  return scope.db.run(async (tx) => {
    await tx
      .insert(agendaSpecialDates)
      .values({ tenantId: scope.auth.tenant.id, date, createdBy: scope.auth.userId, ...values })
      .onConflictDoUpdate({
        target: [agendaSpecialDates.tenantId, agendaSpecialDates.date],
        set: values,
      })
    await audit(tx, scope, {
      action: 'agenda.special_date_saved',
      entity: 'agenda_special_date',
      entityId: null,
      diff: { date, ...values },
    })
    const [saved] = await agendaRepo.specialDates(tx, date, date, { includeInactive: true })
    if (!saved) throw errors.notFound('Fecha especial')
    return saved
  })
}

export function deleteSpecialDate(scope: Scope, date: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const [row] = await tx
      .delete(agendaSpecialDates)
      .where(eq(agendaSpecialDates.date, date))
      .returning({ id: agendaSpecialDates.id })
    if (!row) throw errors.notFound('Fecha especial')
    await audit(tx, scope, {
      action: 'agenda.special_date_deleted',
      entity: 'agenda_special_date',
      entityId: row.id,
      diff: { date },
    })
    return { id: date, deleted: true }
  })
}
