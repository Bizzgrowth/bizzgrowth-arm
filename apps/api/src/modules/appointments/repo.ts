import type { AppointmentCalendarQuery, AppointmentListQuery } from '@inmobiliaria/contracts'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  type SQL,
  sql,
} from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../../db/client'
import {
  appointments,
  leads,
  ownerAvailability,
  owners,
  properties,
  tenants,
  users,
} from '../../db/schema'
import { avatarVersionExpr, leadAvatarPath } from '../inbox/avatar-url'

/* Repositorio de citas: solo acceso a datos (RLS por tenant en `tx`). */

/** quien hizo el último cambio anotado (trigger ), para «Agendada por …». */
const changeUser = alias(users, 'change_user')

export type AppointmentRow = typeof appointments.$inferSelect
export type AppointmentInsert = typeof appointments.$inferInsert

export type AppointmentItemRow = AppointmentRow & {
  lead: {
    id: string
    name: string | null
    phone: string | null
    channel: 'whatsapp' | 'instagram' | 'messenger'
    avatarUrl: string | null
  }
  property: {
    id: string
    title: string
    address: string | null
    propertyCode: string | null
    coverImage: string | null
    status: string
  } | null
  assignedUser: {
    id: string
    fullName: string
    avatarUrl: string | null
    phone: string | null
  } | null
  lastChangeUserName: string | null
}

function itemSelect(tx: Tx) {
  return tx
    .select({
      a: appointments,
      leadName: leads.name,
      leadPhone: leads.phone,
      leadChannel: leads.channel,
      leadAvatar: avatarVersionExpr,
      propId: properties.id,
      propTitle: properties.title,
      propAddress: properties.address,
      propCode: properties.propertyCode,
      propCover: sql<string | null>`${properties.images}[1]`,
      propStatus: properties.status,
      userId: users.id,
      userName: users.fullName,
      userAvatar: users.avatarUrl,
      userPhone: users.phone,
      changeUserName: changeUser.fullName,
    })
    .from(appointments)
    .innerJoin(leads, eq(leads.id, appointments.leadId))
    .leftJoin(properties, eq(properties.id, appointments.propertyId))
    .leftJoin(users, eq(users.id, appointments.assignedTo))
    .leftJoin(changeUser, eq(changeUser.id, appointments.lastChangeUserId))
}

type ItemSelectRow = Awaited<ReturnType<ReturnType<typeof itemSelect>['execute']>>[number]

function toItemRow(r: ItemSelectRow): AppointmentItemRow {
  return {
    ...r.a,
    lead: {
      id: r.a.leadId,
      name: r.leadName,
      phone: r.leadPhone,
      channel: r.leadChannel as AppointmentItemRow['lead']['channel'],
      avatarUrl: r.leadAvatar ? leadAvatarPath(r.a.leadId, 'thumb', r.leadAvatar) : null,
    },
    property: r.propId
      ? {
          id: r.propId,
          title: r.propTitle ?? '',
          address: r.propAddress ?? null,
          propertyCode: r.propCode ?? null,
          coverImage: r.propCover ?? null,
          status: r.propStatus ?? 'active',
        }
      : null,
    assignedUser: r.userId
      ? {
          id: r.userId,
          fullName: r.userName ?? '',
          avatarUrl: r.userAvatar ?? null,
          phone: r.userPhone ?? null,
        }
      : null,
    lastChangeUserName: r.changeUserName ?? null,
  }
}

function assignedFilter(value: string | undefined, userId: string): SQL | undefined {
  if (!value) return undefined
  if (value === 'me') return eq(appointments.assignedTo, userId)
  if (value === 'unassigned') return isNull(appointments.assignedTo)
  return eq(appointments.assignedTo, value)
}

export async function list(tx: Tx, q: AppointmentListQuery, userId: string) {
  const where = and(
    ...[
      q.status?.length ? inArray(appointments.status, q.status) : undefined,
      assignedFilter(q.assignedTo, userId),
      q.leadId ? eq(appointments.leadId, q.leadId) : undefined,
      q.propertyId ? eq(appointments.propertyId, q.propertyId) : undefined,
      q.dateFrom ? gte(appointments.scheduledAt, new Date(q.dateFrom)) : undefined,
      q.dateTo ? lte(appointments.scheduledAt, new Date(q.dateTo)) : undefined,
    ].filter((c): c is SQL => c !== undefined),
  )
  const dir = q.order === 'asc' ? asc : desc
  const col = q.sort === 'createdAt' ? appointments.createdAt : appointments.scheduledAt
  // ("deferred join"): la página sale solo de `appointments` (en el orden del índice); los
  // JOIN con lead, propiedad y asesor se hacen para esas filas, no para todas las del tenant.
  const pageIds = tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(where)
    .orderBy(dir(col), dir(appointments.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
  const [rows, totals] = await Promise.all([
    itemSelect(tx).where(inArray(appointments.id, pageIds)).orderBy(dir(col), dir(appointments.id)),
    tx.select({ n: count() }).from(appointments).where(where),
  ])
  return { rows: rows.map(toItemRow), total: totals[0]?.n ?? 0 }
}

export const CALENDAR_MAX = 500

export async function calendar(tx: Tx, q: AppointmentCalendarQuery, userId: string) {
  const where = and(
    ...[
      gte(appointments.scheduledAt, new Date(q.from)),
      lt(appointments.scheduledAt, new Date(q.to)),
      assignedFilter(q.assignedTo, userId),
      q.status?.length ? inArray(appointments.status, q.status) : undefined,
    ].filter((c): c is SQL => c !== undefined),
  )
  const rows = await itemSelect(tx)
    .where(where)
    .orderBy(asc(appointments.scheduledAt), asc(appointments.id))
    .limit(CALENDAR_MAX)
  return rows.map(toItemRow)
}

export async function findItem(tx: Tx, id: string): Promise<AppointmentItemRow | null> {
  const [row] = await itemSelect(tx).where(eq(appointments.id, id)).limit(1)
  return row ? toItemRow(row) : null
}

export async function findById(tx: Tx, id: string, forUpdate = false) {
  const q = tx.select().from(appointments).where(eq(appointments.id, id)).limit(1)
  const [row] = forUpdate ? await q.for('update') : await q
  return row ?? null
}

export async function insert(tx: Tx, values: AppointmentInsert): Promise<AppointmentRow> {
  const [row] = await tx.insert(appointments).values(values).returning()
  if (!row) throw new Error('No se pudo crear la cita')
  return row
}

export async function update(tx: Tx, id: string, values: Partial<AppointmentInsert>) {
  const [row] = await tx.update(appointments).set(values).where(eq(appointments.id, id)).returning()
  return row ?? null
}

/** Serializa la creación de citas de un mismo lead (deduplicación sin carreras). */
export async function lockLead(tx: Tx, leadId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`appointment:${leadId}`}, 0))`,
  )
}

/** Cita no cancelada del lead (y de la propiedad, si se indica) en ±24 h (deduplicación v1). */
export async function findNearby(
  tx: Tx,
  leadId: string,
  propertyId: string | null,
  at: Date,
  excludeId?: string,
) {
  const day = 24 * 60 * 60 * 1000
  const [row] = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        ...[
          eq(appointments.leadId, leadId),
          ne(appointments.status, 'cancelled'),
          gte(appointments.scheduledAt, new Date(at.getTime() - day)),
          lte(appointments.scheduledAt, new Date(at.getTime() + day)),
          propertyId ? eq(appointments.propertyId, propertyId) : undefined,
          excludeId ? ne(appointments.id, excludeId) : undefined,
        ].filter((c): c is SQL => c !== undefined),
      ),
    )
    .orderBy(asc(appointments.scheduledAt))
    .limit(1)
  return row ?? null
}

export async function leadById(tx: Tx, id: string) {
  const [row] = await tx
    .select({ id: leads.id, name: leads.name })
    .from(leads)
    .where(eq(leads.id, id))
    .limit(1)
  return row ?? null
}

/** Propiedad con su propietario (aprobación de visitas) y el asesor de visitas. */
export async function propertyWithOwner(tx: Tx, id: string) {
  const [row] = await tx
    .select({
      id: properties.id,
      contactForVisits: properties.contactForVisits,
      ownerId: owners.id,
      ownerName: owners.name,
      requiresVisitApproval: owners.requiresVisitApproval,
    })
    .from(properties)
    .leftJoin(owners, eq(owners.id, properties.ownerId))
    .where(eq(properties.id, id))
    .limit(1)
  return row ?? null
}

export async function ownerSlots(tx: Tx, ownerId: string) {
  return tx
    .select({
      dayOfWeek: ownerAvailability.dayOfWeek,
      startTime: ownerAvailability.startTime,
      endTime: ownerAvailability.endTime,
    })
    .from(ownerAvailability)
    .where(and(eq(ownerAvailability.ownerId, ownerId), eq(ownerAvailability.isActive, true)))
    .orderBy(asc(ownerAvailability.dayOfWeek), asc(ownerAvailability.startTime))
}

/** Admin/agent ACTIVO del tenant. */
export async function activeAdvisorExists(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, id), eq(users.isActive, true), inArray(users.role, ['admin', 'agent'])))
    .limit(1)
  return Boolean(row)
}

/** Asesor por defecto (v1): primer admin activo y, si no hay, primer agente activo. */
export async function tenantTimezone(tx: Tx, tenantId: string): Promise<unknown> {
  const [row] = await tx
    .select({ tz: sql<string | null>`${tenants.settings}->>'timezone'` })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  return row?.tz ?? null
}
