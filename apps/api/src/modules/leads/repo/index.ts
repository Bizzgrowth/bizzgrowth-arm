import {
  LEAD_STATUSES,
  type LeadHandler,
  type LeadListQuery,
  type LeadStatus,
} from '@inmobiliaria/contracts'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { matchesSearch, searchColumn } from '../../../db/ops/text-search'
import {
  appointments,
  conversations,
  escalations,
  leadPropertyViews,
  leads,
  properties,
  users,
} from '../../../db/schema'
import { openDataRequestExpr, type RawDataRequestBadge } from '../../data-rights/requests-sql'
import { avatarVersionExpr } from '../../inbox/avatar-url'
import {
  handledByExpr,
  handledByFilter,
  type RawHandledBy,
  statusChangedByNameExpr,
} from '../activity-sql'
import {
  countedLead,
  hasPendingCloseSuggestion,
  isLead,
  pendingCloseSuggestionExpr,
  type RawCloseSuggestion,
} from '../review-sql'

export * from './conversations'

/*
 * Repositorio de leads, conversaciones, mensajes y vistas de propiedades. Siempre con la
 * transacción `withTenant` (RLS). Sin reglas de negocio.
 */

export type LeadRow = typeof leads.$inferSelect
export type LeadInsert = typeof leads.$inferInsert

/** Filtro de asignación ya resuelto (`me` → uuid del usuario). */
export type AssignedFilter = string | 'unassigned' | undefined

export interface LeadFilters {
  status?: LeadStatus[]
  source?: string
  /** Canal de atención (whatsapp | instagram | messenger). */
  channel?: string
  assignedTo?: AssignedFilter
  search?: string
  tag?: string
  scoreMin?: number
  createdFrom?: string
  createdTo?: string
  lastContactFrom?: string
  lastContactTo?: string
  /** verificados / sin verificar. */
  verification?: 'verified' | 'unverified'
  /** solo con sugerencia de cierre pendiente. */
  closeSuggestion?: 'pending'
  /** quién lo atiende (contadores de sus conversaciones). */
  handledBy?: LeadHandler
  /**
   * (interno, sin contrato HTTP): solo los que cuentan en las métricas (`countedLead`:
   * verificados, sin spam y que no son del equipo). Lo usa el copiloto para que la lista de
   * clientes y las estadísticas cuenten lo mismo.
   */
  counted?: boolean
}

/**
 * `leads.search_text` = nombre, correo, teléfono y @usuario normalizados (sin tildes ni
 * mayúsculas, columna generada de la migración 0250) y al final de los índices del listado: el
 * filtro se evalúa sobre el índice, sin leer la tabla ni llamar a unaccent por fila.
 */
const leadSearchText = searchColumn(leads)

function filters(f: LeadFilters): SQL | undefined {
  // listado, tablero, contadores, urgentes, búsqueda (paleta) y API pública: solo LEADS
  // (los contactos que aún no responden viven en la Bandeja). Mismo predicado que los índices
  // parciales `idx_leads_tenant_*`.
  const conds: SQL[] = [isLead]
  if (f.status?.length) conds.push(inArray(leads.status, f.status))
  if (f.source) conds.push(eq(leads.source, f.source))
  if (f.channel) conds.push(eq(leads.channel, f.channel))
  if (f.assignedTo === 'unassigned') conds.push(isNull(leads.assignedTo))
  else if (f.assignedTo) conds.push(eq(leads.assignedTo, f.assignedTo))
  if (f.search) conds.push(matchesSearch([leadSearchText], f.search, { digits: true }))
  if (f.tag) conds.push(sql`${leads.tags} @> array[${f.tag}]::text[]`)
  if (f.scoreMin !== undefined) conds.push(gte(leads.score, f.scoreMin))
  if (f.createdFrom) conds.push(gte(leads.createdAt, new Date(f.createdFrom)))
  if (f.createdTo) conds.push(lte(leads.createdAt, new Date(f.createdTo)))
  if (f.lastContactFrom) conds.push(gte(leads.lastContactAt, new Date(f.lastContactFrom)))
  if (f.lastContactTo) conds.push(lte(leads.lastContactAt, new Date(f.lastContactTo)))
  if (f.verification === 'verified') conds.push(isNotNull(leads.verifiedAt))
  if (f.verification === 'unverified') conds.push(isNull(leads.verifiedAt))
  if (f.closeSuggestion === 'pending') conds.push(hasPendingCloseSuggestion)
  if (f.handledBy) conds.push(handledByFilter(f.handledBy))
  if (f.counted) conds.push(countedLead)
  return and(...conds)
}

/** Alguna conversación abierta del lead con el bot en pausa. */
const botPausedExpr = sql<boolean>`exists (select 1 from ${conversations} c
  where c.lead_id = "leads"."id" and c.status <> 'closed' and c.bot_paused)`

/** Escalación crítica abierta. */
const criticalExpr = sql<boolean>`exists (select 1 from ${escalations} e
  where e.lead_id = "leads"."id" and e.priority = 'critical' and e.status in ('open', 'in_progress'))`

/** visitas marcadas «No asistió» (insignia «2 inasistencias»; índice por lead de citas). */
const noShowExpr = sql<number>`(select count(*)::int from ${appointments} a
  where a.lead_id = "leads"."id" and a.status = 'no_show')`

/** Leads con escalación crítica abierta (mismo criterio que `criticalExpr`, como semi-join). */
const criticalLeadIds = sql`${leads.id} in (select e.lead_id from ${escalations} e
  where e.priority = 'critical' and e.status in ('open', 'in_progress') and e.lead_id is not null)`

const itemColumns = {
  l: leads,
  assignedId: users.id,
  assignedName: users.fullName,
  assignedAvatar: users.avatarUrl,
  botPaused: botPausedExpr,
  hasCriticalEscalation: criticalExpr,
  closeSuggestion: pendingCloseSuggestionExpr,
  dataRequest: openDataRequestExpr,
  noShowCount: noShowExpr,
  // foto guardada (versión), quién lo atiende y quién cambió el estado.
  avatarVersion: avatarVersionExpr,
  handledBy: handledByExpr,
  statusChangedByName: statusChangedByNameExpr,
}

export type LeadItemRow = LeadRow & {
  assignedUser: { id: string; fullName: string; avatarUrl: string | null } | null
  botPaused: boolean
  hasCriticalEscalation: boolean
  closeSuggestion: RawCloseSuggestion | null
  dataRequest: RawDataRequestBadge | null
  noShowCount: number
  avatarVersion: string | null
  handledBy: RawHandledBy | null
  statusChangedByName: string | null
}

type RawItem = {
  l: LeadRow
  assignedId: string | null
  assignedName: string | null
  assignedAvatar: string | null
  botPaused: boolean
  hasCriticalEscalation: boolean
  closeSuggestion: RawCloseSuggestion | null
  dataRequest: RawDataRequestBadge | null
  noShowCount: number | string | null
  avatarVersion: string | null
  handledBy: RawHandledBy | null
  statusChangedByName: string | null
}

const toItemRow = (r: RawItem): LeadItemRow => ({
  ...r.l,
  assignedUser: r.assignedId
    ? { id: r.assignedId, fullName: r.assignedName ?? '', avatarUrl: r.assignedAvatar }
    : null,
  botPaused: Boolean(r.botPaused),
  hasCriticalEscalation: Boolean(r.hasCriticalEscalation),
  closeSuggestion: r.closeSuggestion ?? null,
  dataRequest: r.dataRequest ?? null,
  noShowCount: Number(r.noShowCount ?? 0),
  avatarVersion: r.avatarVersion ?? null,
  handledBy: r.handledBy ?? null,
  statusChangedByName: r.statusChangedByName ?? null,
})

function orderBy(sort: LeadListQuery['sort'], order: LeadListQuery['order']): SQL[] {
  const dir = order === 'asc' ? 'asc' : 'desc'
  const col: Record<LeadListQuery['sort'], SQL> = {
    lastContactAt: sql`${leads.lastContactAt}`,
    createdAt: sql`${leads.createdAt}`,
    updatedAt: sql`${leads.updatedAt}`,
    score: sql`${leads.score}`,
    name: sql`lower(${leads.name})`,
  }
  // Nulos siempre al final; desempate estable por id.
  return [sql`${col[sort]} ${sql.raw(dir)} nulls last`, sql`${leads.id} ${sql.raw(dir)}`]
}

export async function list(
  tx: Tx,
  f: LeadFilters,
  page: { page: number; pageSize: number; sort: LeadListQuery['sort']; order: 'asc' | 'desc' },
) {
  const where = filters(f)
  const order = orderBy(page.sort, page.order)
  // ("deferred join"): la página se resuelve SOLO con ids (recorrido del índice, sin las
  // subconsultas por fila); las columnas calculadas se evalúan para esas filas nada más. Así una
  // página profunda no evalúa las insignias de los miles de filas que salta el OFFSET.
  const pageIds = tx
    .select({ id: leads.id })
    .from(leads)
    .where(where)
    .orderBy(...order)
    .limit(page.pageSize)
    .offset((page.page - 1) * page.pageSize)
  const [rows, totals] = await Promise.all([
    tx
      .select(itemColumns)
      .from(leads)
      .leftJoin(users, eq(users.id, leads.assignedTo))
      .where(inArray(leads.id, pageIds))
      .orderBy(...order),
    tx.select({ n: count() }).from(leads).where(where),
  ])
  return { rows: rows.map(toItemRow), total: totals[0]?.n ?? 0 }
}

export async function countByStatus(tx: Tx, f: LeadFilters): Promise<Map<string, number>> {
  const rows = await tx
    .select({ status: leads.status, n: count() })
    .from(leads)
    .where(filters(f))
    .groupBy(leads.status)
  return new Map(rows.map((r) => [r.status, r.n]))
}

/**
 * Las `limit` tarjetas más recientes de cada estado, en UNA consulta. una subconsulta
 * LATERAL por estado que lee `idx_leads_tenant_status_contact` en orden y se detiene en `limit`
 * (antes: `row_number()` sobre TODOS los leads del tenant, que ordenaba el tenant entero).
 */
export async function boardItems(tx: Tx, f: LeadFilters, limit: number): Promise<LeadItemRow[]> {
  const statuses = f.status?.length ? f.status : [...LEAD_STATUSES]
  const ids = sql`select b.id from unnest(array[${sql.join(
    statuses.map((st) => sql`${st}`),
    sql`, `,
  )}]::text[]) as st(status)
    cross join lateral (
      select ${leads.id} from ${leads}
      where ${leads.status} = st.status${filtersExceptStatus(f)}
      order by ${leads.lastContactAt} desc nulls last, ${leads.id} desc
      limit ${limit}
    ) b`
  const rows = await tx
    .select(itemColumns)
    .from(leads)
    .leftJoin(users, eq(users.id, leads.assignedTo))
    .where(sql`${leads.id} in (${ids})`)
    .orderBy(...orderBy('lastContactAt', 'desc'))
  return rows.map(toItemRow)
}

/** `and …` con los filtros salvo el estado (lo fija cada LATERAL del tablero). */
function filtersExceptStatus(f: LeadFilters): SQL {
  const rest = filters({ ...f, status: undefined })
  return rest ? sql` and ${rest}` : sql``
}

export async function urgentItems(tx: Tx, f: LeadFilters, limit: number) {
  const rows = await tx
    .select(itemColumns)
    .from(leads)
    .leftJoin(users, eq(users.id, leads.assignedTo))
    // semi-join desde las escalaciones críticas abiertas (pocas) en lugar de probar un
    // EXISTS en cada lead del tenant hasta llenar el límite.
    .where(and(filters(f), criticalLeadIds))
    .orderBy(...orderBy('lastContactAt', 'desc'))
    .limit(limit)
  return rows.map(toItemRow)
}

export async function findItem(tx: Tx, id: string): Promise<LeadItemRow | null> {
  const [row] = await tx
    .select(itemColumns)
    .from(leads)
    .leftJoin(users, eq(users.id, leads.assignedTo))
    .where(eq(leads.id, id))
    .limit(1)
  return row ? toItemRow(row) : null
}

export async function findById(tx: Tx, id: string, lock = false): Promise<LeadRow | null> {
  const q = tx.select().from(leads).where(eq(leads.id, id)).limit(1)
  const [row] = lock ? await q.for('update') : await q
  return row ?? null
}

export async function counts(tx: Tx, leadId: string) {
  const [row] = await tx
    .select({
      conversations: sql<number>`(select count(*)::int from ${conversations} where ${conversations.leadId} = ${leadId})`,
      appointments: sql<number>`(select count(*)::int from ${appointments} where ${appointments.leadId} = ${leadId})`,
      propertyViews: sql<number>`(select count(*)::int from ${leadPropertyViews} where ${leadPropertyViews.leadId} = ${leadId})`,
      openEscalations: sql<number>`(select count(*)::int from ${escalations} where ${escalations.leadId} = ${leadId} and ${escalations.status} in ('open', 'in_progress'))`,
    })
    .from(sql`(select 1) as one`)
  return {
    conversations: row?.conversations ?? 0,
    appointments: row?.appointments ?? 0,
    propertyViews: row?.propertyViews ?? 0,
    openEscalations: row?.openEscalations ?? 0,
  }
}

/** CONTACTO de WhatsApp (aún no es lead) con ese teléfono, bloqueado para promoverlo. */
export async function findWhatsappContact(tx: Tx, phone: string): Promise<LeadRow | null> {
  const [row] = await tx
    .select()
    .from(leads)
    .where(and(eq(leads.channel, 'whatsapp'), eq(leads.phone, phone), isNull(leads.leadSince)))
    .limit(1)
    .for('update')
  return row ?? null
}

export async function insert(tx: Tx, values: LeadInsert): Promise<LeadRow> {
  const [row] = await tx.insert(leads).values(values).returning()
  if (!row) throw new Error('No se pudo crear el lead')
  return row
}

export async function update(tx: Tx, id: string, values: Partial<LeadInsert>) {
  const [row] = await tx.update(leads).set(values).where(eq(leads.id, id)).returning()
  return row ?? null
}

export async function remove(tx: Tx, id: string): Promise<LeadRow | null> {
  const [row] = await tx.delete(leads).where(eq(leads.id, id)).returning()
  return row ?? null
}

/**
 * Serializa las altas de leads del tenant (límite mensual del plan sin carreras) y cuenta
 * los creados desde el inicio del mes en la zona horaria dada.
 */
export async function lockAndCountMonthLeads(
  tx: Tx,
  tenantId: string,
  timezone: string,
): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`leads_month:${tenantId}`}, 0))`,
  )
  const [row] = await tx
    .select({ n: count() })
    .from(leads)
    .where(
      and(
        // un contacto que aún no responde no cuenta; al promoverse toma `created_at = now()`.
        isLead,
        gte(
          leads.createdAt,
          sql`(date_trunc('month', now() at time zone ${timezone}) at time zone ${timezone})`,
        ),
      ),
    )
  return row?.n ?? 0
}

// --- Vistas de propiedades -------------------------------------------------------------

const viewColumns = {
  v: leadPropertyViews,
  p: {
    id: properties.id,
    title: properties.title,
    address: properties.address,
    price: properties.price,
    rentPrice: properties.rentPrice,
    images: properties.images,
    operationType: properties.operationType,
    status: properties.status,
  },
}

export async function propertyViews(tx: Tx, leadId: string) {
  return tx
    .select(viewColumns)
    .from(leadPropertyViews)
    .innerJoin(properties, eq(properties.id, leadPropertyViews.propertyId))
    .where(eq(leadPropertyViews.leadId, leadId))
    .orderBy(desc(leadPropertyViews.viewedAt), asc(leadPropertyViews.id))
}

export async function propertyView(tx: Tx, leadId: string, propertyId: string) {
  const [row] = await tx
    .select(viewColumns)
    .from(leadPropertyViews)
    .innerJoin(properties, eq(properties.id, leadPropertyViews.propertyId))
    .where(and(eq(leadPropertyViews.leadId, leadId), eq(leadPropertyViews.propertyId, propertyId)))
    .limit(1)
  return row ?? null
}

export async function upsertPropertyView(
  tx: Tx,
  values: {
    tenantId: string
    leadId: string
    propertyId: string
    source: string
    notes: string | null | undefined
  },
) {
  await tx
    .insert(leadPropertyViews)
    .values({ ...values, notes: values.notes ?? null })
    .onConflictDoUpdate({
      target: [leadPropertyViews.leadId, leadPropertyViews.propertyId],
      set: {
        viewedAt: sql`now()`,
        source: values.source,
        ...(values.notes !== undefined ? { notes: values.notes } : {}),
      },
    })
}

export async function deletePropertyView(tx: Tx, leadId: string, propertyId: string) {
  const [row] = await tx
    .delete(leadPropertyViews)
    .where(and(eq(leadPropertyViews.leadId, leadId), eq(leadPropertyViews.propertyId, propertyId)))
    .returning({ id: leadPropertyViews.id })
  return row ?? null
}

export async function propertyExists(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: properties.id })
    .from(properties)
    .where(eq(properties.id, id))
    .limit(1)
  return Boolean(row)
}
