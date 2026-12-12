import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  type PropertyListQuery,
} from '@inmobiliaria/contracts'
import {
  type AnyColumn,
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { matchesSearch, searchColumn } from '../../db/ops/text-search'
import {
  appointments,
  escalations,
  leadPropertyViews,
  owners,
  properties,
  users,
} from '../../db/schema'

/*
 * Repositorio de propiedades: SOLO acceso a datos (sin reglas de negocio ni HTTP).
 * Recibe siempre la transacción `tx` abierta con `withTenant` → RLS filtra por tenant; por eso
 * no hace falta (ni se debe confiar en) un `where tenant_id = …` adicional en lecturas.
 * En inserciones el `tenantId` lo pone el servicio desde la sesión (RLS lo verifica).
 */

export type PropertyRow = typeof properties.$inferSelect
export type PropertyInsert = typeof properties.$inferInsert
export type OwnerRef = { id: string; name: string; phone: string }

/** Escapa comodines de LIKE en texto del usuario. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`)
}

/** `unaccent(lower(col)) ILIKE unaccent(lower('%texto%'))` (búsqueda sin tildes). */
function ilikeUnaccent(column: AnyColumn | SQL, text: string): SQL {
  const pattern = `%${escapeLike(text.toLowerCase())}%`
  return sql`public.unaccent('public.unaccent'::regdictionary, lower(coalesce(${column}, ''))) ilike public.unaccent('public.unaccent'::regdictionary, ${pattern})`
}

function filters(q: PropertyListQuery): SQL | undefined {
  const conds: (SQL | undefined)[] = []
  if (q.propertyType) conds.push(eq(properties.propertyType, q.propertyType))
  if (q.operationType === 'sale') {
    conds.push(or(eq(properties.operationType, 'sale'), eq(properties.isForSale, true)))
  } else if (q.operationType === 'rent') {
    conds.push(or(eq(properties.operationType, 'rent'), eq(properties.isForRent, true)))
  }
  if (q.status) conds.push(eq(properties.status, q.status))
  if (q.city) conds.push(ilikeUnaccent(properties.city, q.city))
  if (q.zone) conds.push(ilikeUnaccent(properties.zone, q.zone))
  // En arriendo el precio relevante es el canon (`rent_price`, o `price` si no hay canon).
  const priceCol =
    q.operationType === 'rent'
      ? sql`coalesce(${properties.rentPrice}, ${properties.price})`
      : sql`${properties.price}`
  if (q.priceMin !== undefined) conds.push(sql`${priceCol} >= ${q.priceMin}`)
  if (q.priceMax !== undefined) conds.push(sql`${priceCol} <= ${q.priceMax}`)
  if (q.bedroomsMin !== undefined) conds.push(gte(properties.bedrooms, q.bedroomsMin))
  if (q.isFeatured !== undefined) conds.push(eq(properties.isFeatured, q.isFeatured))
  if (q.ownerId) conds.push(eq(properties.ownerId, q.ownerId))
  if (q.search) {
    // Título, descripción, zona, ciudad y código (`search_text`) o la dirección
    // (`search_address`), ya normalizados en columnas generadas: sin unaccent por fila.
    conds.push(
      matchesSearch(
        [searchColumn(properties), searchColumn(properties, 'search_address')],
        q.search,
      ),
    )
  }
  return and(...conds.filter((c): c is SQL => c !== undefined))
}

const SORT_COLUMNS = {
  createdAt: properties.createdAt,
  updatedAt: properties.updatedAt,
  price: properties.price,
  title: properties.title,
  viewCount: properties.viewCount,
  propertyCode: properties.propertyCode,
} as const

export async function list(
  tx: Tx,
  q: PropertyListQuery,
): Promise<{
  rows: (PropertyRow & { owner: OwnerRef | null; assistantShownCount: number })[]
  total: number
}> {
  const where = filters(q)
  const col = SORT_COLUMNS[q.sort]
  const dir = q.order === 'asc' ? asc : desc
  // ("deferred join"): la página se resuelve solo con ids (en el orden del índice, sin
  // ordenar filas completas); el JOIN con el propietario se hace para esas filas.
  const pageIds = tx
    .select({ id: properties.id })
    .from(properties)
    .where(where)
    .orderBy(dir(col), dir(properties.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
  const [rows, totals] = await Promise.all([
    tx
      .select({
        p: properties,
        ownerId: owners.id,
        ownerName: owners.name,
        ownerPhone: owners.phone,
        // Leads a los que el asistente mostró el inmueble (aparte de las visitas del portal).
        assistantShown: sql<number>`(select count(*)::int from ${leadPropertyViews}
          where ${leadPropertyViews.propertyId} = ${properties.id}
            and ${leadPropertyViews.source} = 'whatsapp_bot')`,
      })
      .from(properties)
      .leftJoin(owners, eq(owners.id, properties.ownerId))
      .where(inArray(properties.id, pageIds))
      .orderBy(dir(col), dir(properties.id)),
    tx.select({ n: count() }).from(properties).where(where),
  ])
  return {
    rows: rows.map((r) => ({
      ...r.p,
      owner: r.ownerId
        ? { id: r.ownerId, name: r.ownerName ?? '', phone: r.ownerPhone ?? '' }
        : null,
      assistantShownCount: Number(r.assistantShown ?? 0),
    })),
    total: totals[0]?.n ?? 0,
  }
}

export async function findById(tx: Tx, id: string): Promise<PropertyRow | null> {
  const [row] = await tx.select().from(properties).where(eq(properties.id, id)).limit(1)
  return row ?? null
}

export async function findDetail(tx: Tx, id: string) {
  const [row] = await tx
    .select({
      p: properties,
      ownerId: owners.id,
      ownerName: owners.name,
      ownerPhone: owners.phone,
      contactId: users.id,
      contactName: users.fullName,
      contactAvatar: users.avatarUrl,
      contactPhone: users.phone,
    })
    .from(properties)
    .leftJoin(owners, eq(owners.id, properties.ownerId))
    .leftJoin(users, eq(users.id, properties.contactForVisits))
    .where(eq(properties.id, id))
    .limit(1)
  if (!row) return null
  return {
    ...row.p,
    owner: row.ownerId
      ? { id: row.ownerId, name: row.ownerName ?? '', phone: row.ownerPhone ?? '' }
      : null,
    contactForVisitsUser: row.contactId
      ? {
          id: row.contactId,
          fullName: row.contactName ?? '',
          avatarUrl: row.contactAvatar ?? null,
          phone: row.contactPhone ?? null,
        }
      : null,
  }
}

export async function insert(tx: Tx, values: PropertyInsert): Promise<PropertyRow> {
  const [row] = await tx.insert(properties).values(values).returning()
  if (!row) throw new Error('No se pudo crear la propiedad')
  return row
}

export async function update(
  tx: Tx,
  id: string,
  values: Partial<PropertyInsert>,
): Promise<PropertyRow | null> {
  const [row] = await tx.update(properties).set(values).where(eq(properties.id, id)).returning()
  return row ?? null
}

export async function remove(tx: Tx, id: string): Promise<PropertyRow | null> {
  const [row] = await tx.delete(properties).where(eq(properties.id, id)).returning()
  return row ?? null
}

/** URLs (de la lista dada) que otras propiedades del tenant siguen usando (p. ej. duplicadas). */
export async function urlsStillReferenced(
  tx: Tx,
  urls: string[],
  excludeId: string,
): Promise<Set<string>> {
  if (urls.length === 0) return new Set()
  const rows = await tx.execute<{ url: string }>(sql`
    select distinct u.url
    from ${properties} p, unnest(p.images || p.videos) as u(url)
    where p.id <> ${excludeId} and ${inArray(sql`u.url`, urls)}`)
  return new Set(Array.from(rows, (r) => r.url))
}

/** P-1: suma una vista y marca la fecha. */
export async function incrementView(tx: Tx, id: string) {
  const [row] = await tx
    .update(properties)
    .set({ viewCount: sql`${properties.viewCount} + 1`, lastViewedAt: sql`now()` })
    .where(eq(properties.id, id))
    .returning({
      id: properties.id,
      viewCount: properties.viewCount,
      lastViewedAt: properties.lastViewedAt,
    })
  return row ?? null
}

export async function stats(tx: Tx, id: string) {
  const [leadsRow, apptRows, escRow, upcomingRow] = await Promise.all([
    tx
      .select({ n: sql<number>`count(distinct ${leadPropertyViews.leadId})::int` })
      .from(leadPropertyViews)
      .where(eq(leadPropertyViews.propertyId, id)),
    tx
      .select({ status: appointments.status, n: count() })
      .from(appointments)
      .where(eq(appointments.propertyId, id))
      .groupBy(appointments.status),
    tx
      .select({ n: count() })
      .from(escalations)
      .where(
        and(eq(escalations.propertyId, id), inArray(escalations.status, ['open', 'in_progress'])),
      ),
    tx
      .select({ n: count() })
      .from(appointments)
      .where(
        and(
          eq(appointments.propertyId, id),
          gte(appointments.scheduledAt, sql`now()`),
          inArray(appointments.status, ['scheduled', 'confirmed', 'pending_approval']),
        ),
      ),
  ])
  const byStatus = Object.fromEntries(APPOINTMENT_STATUSES.map((st) => [st, 0])) as Record<
    AppointmentStatus,
    number
  >
  let total = 0
  for (const r of apptRows) {
    byStatus[r.status as AppointmentStatus] = r.n
    total += r.n
  }
  return {
    distinctLeads: leadsRow[0]?.n ?? 0,
    appointmentsTotal: total,
    appointmentsByStatus: byStatus,
    upcoming: upcomingRow[0]?.n ?? 0,
    openEscalations: escRow[0]?.n ?? 0,
  }
}

/** ¿El propietario existe en el tenant (RLS)? */
export async function ownerExists(tx: Tx, ownerId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.id, ownerId))
    .limit(1)
  return Boolean(row)
}

/** ¿El usuario es admin/agent ACTIVO del tenant (RLS)? */
export async function activeAdvisorExists(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(eq(users.id, userId), eq(users.isActive, true), inArray(users.role, ['admin', 'agent'])),
    )
    .limit(1)
  return Boolean(row)
}
