import {
  type SpecialDate,
  type SpecialDateKind,
  tenantSettingsSchema,
  type WeekSlot,
  type WorkingHours,
} from '@inmobiliaria/contracts'
import { and, asc, eq, gt, gte, inArray, lt, lte, ne, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  advisorAvailability,
  advisorBlocks,
  agendaSpecialDates,
  appointments,
  leads,
  ownerAvailability,
  owners,
  properties,
  tenants,
  users,
  visitSchedules,
} from '../../db/schema'
import type { BusyRange, DayWindow } from './availability'
import { safeTimezone } from './rules'

/*
 * Datos de la agenda con la RLS del llamador (`tx` del tenant): franjas del propietario y
 * de los asesores, citas activas que ocupan cupo y bloqueos. Solo lectura.
 */

export const SLOT_ACTIVE_STATUSES = ['scheduled', 'confirmed', 'pending_approval'] as const

export interface TenantAgendaInfo {
  timezone: string
  country: string
  workingHours: WorkingHours
}

export async function tenantAgendaInfo(tx: Tx, tenantId: string): Promise<TenantAgendaInfo> {
  const [t] = await tx
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
  const parsed = tenantSettingsSchema.safeParse(t?.settings ?? {})
  const settings = parsed.success ? parsed.data : tenantSettingsSchema.parse({})
  return {
    timezone: safeTimezone(settings.timezone),
    country: settings.country,
    workingHours: settings.working_hours,
  }
}

export interface PropertyAgenda {
  id: string
  title: string
  contactForVisits: string | null
  ownerId: string | null
  ownerName: string | null
  requiresApproval: boolean
  visitScheduleId: string | null
}

export async function propertyAgenda(tx: Tx, propertyId: string): Promise<PropertyAgenda | null> {
  const [p] = await tx
    .select({
      id: properties.id,
      title: properties.title,
      contactForVisits: properties.contactForVisits,
      ownerId: owners.id,
      ownerName: owners.name,
      requiresApproval: owners.requiresVisitApproval,
      visitScheduleId: properties.visitScheduleId,
    })
    .from(properties)
    .leftJoin(owners, eq(owners.id, properties.ownerId))
    .where(eq(properties.id, propertyId))
  if (!p) return null
  return { ...p, requiresApproval: Boolean(p.ownerId && p.requiresApproval) }
}

export async function ownerWindows(tx: Tx, ownerId: string): Promise<DayWindow[]> {
  const rows = await tx
    .select()
    .from(ownerAvailability)
    .where(and(eq(ownerAvailability.ownerId, ownerId), eq(ownerAvailability.isActive, true)))
    .orderBy(asc(ownerAvailability.dayOfWeek), asc(ownerAvailability.startTime))
  return rows.map((r) => ({ dayOfWeek: r.dayOfWeek, start: r.startTime, end: r.endTime }))
}

/** horario de visitas del inmueble (sala de ventas, edificio). */
export async function visitSchedule(
  tx: Tx,
  id: string,
): Promise<{ id: string; name: string; slots: WeekSlot[] } | null> {
  const [s] = await tx
    .select({ id: visitSchedules.id, name: visitSchedules.name, slots: visitSchedules.slots })
    .from(visitSchedules)
    .where(and(eq(visitSchedules.id, id), eq(visitSchedules.isActive, true)))
  return s ?? null
}

export const slotsToWindows = (slots: readonly WeekSlot[]): DayWindow[] =>
  slots.map((s) => ({ dayOfWeek: s.dayOfWeek, start: s.startTime, end: s.endTime }))

const hhmmOrNull = (t: string | null) => (t ? t.slice(0, 5) : null)

/**
 * fechas especiales entre dos días locales (incluidos). La agenda solo usa las ACTIVAS; el
 * panel las lista todas (`includeInactive`).
 */
export async function specialDates(
  tx: Tx,
  fromYmd: string,
  toYmd: string,
  opts: { includeInactive?: boolean } = {},
): Promise<SpecialDate[]> {
  const conds = [gte(agendaSpecialDates.date, fromYmd), lte(agendaSpecialDates.date, toYmd)]
  if (!opts.includeInactive) conds.push(eq(agendaSpecialDates.isActive, true))
  const rows = await tx
    .select()
    .from(agendaSpecialDates)
    .where(and(...conds))
    .orderBy(asc(agendaSpecialDates.date))
  return rows.map((r) => ({
    date: r.date,
    kind: r.kind as SpecialDateKind,
    startTime: hhmmOrNull(r.startTime),
    endTime: hhmmOrNull(r.endTime),
    note: r.note,
    isActive: r.isActive,
  }))
}

/** Asesores activos (admin y agente), del más antiguo al más nuevo. */
export async function activeStaff(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.isActive, true), inArray(users.role, ['admin', 'agent'])))
    .orderBy(asc(users.createdAt))
  return rows.map((r) => r.id)
}

export async function leadAdvisor(tx: Tx, leadId: string): Promise<string | null> {
  const [l] = await tx
    .select({ assignedTo: leads.assignedTo })
    .from(leads)
    .where(eq(leads.id, leadId))
  return l?.assignedTo ?? null
}

/** Franjas propias de cada asesor (sin filas = usa el horario del equipo). */
export async function advisorWindows(tx: Tx, userIds: string[]): Promise<Map<string, DayWindow[]>> {
  const out = new Map<string, DayWindow[]>()
  if (userIds.length === 0) return out
  const rows = await tx
    .select()
    .from(advisorAvailability)
    .where(
      and(inArray(advisorAvailability.userId, userIds), eq(advisorAvailability.isActive, true)),
    )
  for (const r of rows) {
    const list = out.get(r.userId) ?? []
    list.push({ dayOfWeek: r.dayOfWeek, start: r.startTime, end: r.endTime })
    out.set(r.userId, list)
  }
  return out
}

interface BusyQuery {
  from: Date
  to: Date
  excludeAppointmentId?: string | null
}

const rangeOverlap = (col: 'visit_range' | 'advisor_range', q: BusyQuery): SQL =>
  sql`${sql.raw(col)} && tstzrange(${q.from.toISOString()}::timestamptz, ${q.to.toISOString()}::timestamptz, '[)')`

function activeSlotConds(q: BusyQuery): SQL[] {
  const conds: SQL[] = [
    inArray(appointments.status, [...SLOT_ACTIVE_STATUSES]),
    eq(appointments.slotEnforced, true),
  ]
  if (q.excludeAppointmentId) conds.push(ne(appointments.id, q.excludeAppointmentId))
  return conds
}

export interface AdvisorBusy {
  ranges: BusyRange[]
  /** Inicios de las citas (para contar visitas por día). */
  starts: Date[]
}

/** Citas activas (con su margen) y bloqueos de cada asesor que tocan [from, to). */
export async function advisorBusy(
  tx: Tx,
  userIds: string[],
  q: BusyQuery,
): Promise<Map<string, AdvisorBusy>> {
  const out = new Map<string, AdvisorBusy>()
  for (const id of userIds) out.set(id, { ranges: [], starts: [] })
  if (userIds.length === 0) return out
  const appts = await tx
    .select({
      userId: appointments.assignedTo,
      start: sql<string>`lower(advisor_range)`,
      end: sql<string>`upper(advisor_range)`,
    })
    .from(appointments)
    .where(
      and(
        inArray(appointments.assignedTo, userIds),
        rangeOverlap('advisor_range', q),
        ...activeSlotConds(q),
      ),
    )
  for (const a of appts) {
    const entry = a.userId ? out.get(a.userId) : undefined
    if (!entry) continue
    const start = new Date(a.start)
    entry.ranges.push({ start: start.getTime(), end: new Date(a.end).getTime() })
    entry.starts.push(start)
  }
  const blocks = await tx
    .select({
      userId: advisorBlocks.userId,
      start: advisorBlocks.startsAt,
      end: advisorBlocks.endsAt,
    })
    .from(advisorBlocks)
    .where(
      and(
        inArray(advisorBlocks.userId, userIds),
        lt(advisorBlocks.startsAt, q.to),
        gt(advisorBlocks.endsAt, q.from),
      ),
    )
  for (const b of blocks) {
    out.get(b.userId)?.ranges.push({ start: b.start.getTime(), end: b.end.getTime() })
  }
  return out
}

/** Visitas activas del inmueble que tocan [from, to). */
export async function propertyBusy(tx: Tx, propertyId: string, q: BusyQuery): Promise<BusyRange[]> {
  const rows = await tx
    .select({
      start: sql<string>`lower(visit_range)`,
      end: sql<string>`upper(visit_range)`,
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.propertyId, propertyId),
        rangeOverlap('visit_range', q),
        ...activeSlotConds(q),
      ),
    )
  return rows.map((r) => ({ start: new Date(r.start).getTime(), end: new Date(r.end).getTime() }))
}

/**
 * serializa «elegir asesor + tomar la franja» de un tenant (candado de transacción, se suelta
 * al confirmar o revertir). Sin él, dos solicitudes que eligen al mismo asesor chocan en la EXCLUDE
 * y PostgreSQL puede resolverlo como interbloqueo (40P01): la perdedora se revierte mientras la
 * ganadora aún no confirma, relee una agenda sin esa cita, vuelve a elegir al mismo asesor y termina
 * en un 409 aunque otro asesor estaba libre. Con el candado, la segunda ve la cita de la primera ya
 * confirmada. Orden de candados: fila de la cita → candado del lead → este (siempre en ese orden).
 * La EXCLUDE sigue siendo la garantía final; esto evita el choque en vez de reintentarlo.
 */
export async function lockAgenda(tx: Tx, tenantId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`agenda:${tenantId}`}, 0))`)
}
