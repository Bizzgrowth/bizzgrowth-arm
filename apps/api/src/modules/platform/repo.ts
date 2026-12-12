import type {
  PartnerRequestListQuery,
  PlatformAuditQuery,
  PlatformTenantListQuery,
} from '@inmobiliaria/contracts'
import { and, count, desc, eq, ilike, like, or, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { auditLog, partnerRequests, tenants, user, users } from '../../db/schema'
import { escapeLike } from '../properties/repo'

/*
 * Lecturas/escrituras de la consola de plataforma. TODAS corren con el pool de sistema
 * (`withSystem`, app_admin): son entre tenants por definición. Cada función filtra por id
 * explícito; ninguna recibe datos de un tenant desde la sesión de un usuario de inmobiliaria
 * (la ruta ya exigió `platform_admins` + 2FA).
 */

export type PartnerRequestRow = typeof partnerRequests.$inferSelect
export type TenantRow = typeof tenants.$inferSelect

// --- Solicitudes ----------------------------------------------------------------------------

export async function listRequests(tx: Tx, q: PartnerRequestListQuery) {
  const conds: SQL[] = []
  if (q.status) conds.push(eq(partnerRequests.status, q.status))
  if (q.q) {
    const p = `%${escapeLike(q.q)}%`
    const s = or(
      ilike(partnerRequests.companyName, p),
      ilike(partnerRequests.contactName, p),
      ilike(partnerRequests.email, p),
      ilike(partnerRequests.cities, p),
      ilike(sql`coalesce(${partnerRequests.nit}, '')`, p),
    )
    if (s) conds.push(s)
  }
  const where = and(...conds)
  const [rows, totals] = await Promise.all([
    tx
      .select()
      .from(partnerRequests)
      .where(where)
      .orderBy(desc(partnerRequests.createdAt), desc(partnerRequests.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(partnerRequests).where(where),
  ])
  return { rows, total: totals[0]?.n ?? 0 }
}

export async function findRequest(tx: Tx, id: string, opts: { forUpdate?: boolean } = {}) {
  const query = tx.select().from(partnerRequests).where(eq(partnerRequests.id, id)).limit(1)
  const [row] = opts.forUpdate ? await query.for('update') : await query
  return row ?? null
}

export async function updateRequest(
  tx: Tx,
  id: string,
  values: Partial<typeof partnerRequests.$inferInsert>,
) {
  const [row] = await tx
    .update(partnerRequests)
    .set(values)
    .where(eq(partnerRequests.id, id))
    .returning()
  return row ?? null
}

export async function requestStatusCounts(tx: Tx) {
  return tx
    .select({ status: partnerRequests.status, n: count() })
    .from(partnerRequests)
    .groupBy(partnerRequests.status)
}

export async function userName(tx: Tx, id: string): Promise<string | null> {
  const [row] = await tx.select({ name: user.name }).from(user).where(eq(user.id, id)).limit(1)
  return row?.name ?? null
}

/** Inmobiliaria creada al aprobar la solicitud (la enlaza la auditoría `partner_request.approved`). */
export async function tenantOfRequest(tx: Tx, requestId: string) {
  const [row] = await tx
    .select({ id: tenants.id, name: tenants.name, slug: tenants.slug })
    .from(auditLog)
    .innerJoin(tenants, eq(tenants.id, auditLog.tenantId))
    .where(
      and(
        eq(auditLog.action, 'partner_request.approved'),
        eq(auditLog.entity, 'partner_request'),
        eq(auditLog.entityId, requestId),
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(1)
  return row ?? null
}

// --- Inmobiliarias --------------------------------------------------------------------------

const countsSelect = {
  properties: sql<number>`(select count(*)::int from public.properties p where p.tenant_id = "tenants"."id")`,
  activeProperties: sql<number>`(select count(*)::int from public.properties p where p.tenant_id = "tenants"."id" and p.status = 'active')`,
  // solo leads (no los contactos que aún no responden).
  leads: sql<number>`(select count(*)::int from public.leads l where l.tenant_id = "tenants"."id" and l.lead_since is not null)`,
  users: sql<number>`(select count(*)::int from public.users u where u.tenant_id = "tenants"."id" and u.is_active)`,
}

export type TenantWithCounts = TenantRow & {
  counts: { properties: number; activeProperties: number; leads: number; users: number }
}

function withCounts(
  rows: (TenantRow & {
    cProperties: number
    cActiveProperties: number
    cLeads: number
    cUsers: number
  })[],
): TenantWithCounts[] {
  return rows.map(({ cProperties, cActiveProperties, cLeads, cUsers, ...t }) => ({
    ...t,
    counts: {
      properties: Number(cProperties),
      activeProperties: Number(cActiveProperties),
      leads: Number(cLeads),
      users: Number(cUsers),
    },
  }))
}

function tenantColumns() {
  return {
    id: tenants.id,
    name: tenants.name,
    slug: tenants.slug,
    logoUrl: tenants.logoUrl,
    logoSourceUrl: tenants.logoSourceUrl,
    logoCrop: tenants.logoCrop,
    settings: tenants.settings,
    publicSettings: tenants.publicSettings,
    plan: tenants.plan,
    botPrompt: tenants.botPrompt,
    status: tenants.status,
    suspendedAt: tenants.suspendedAt,
    suspendedReason: tenants.suspendedReason,
    portalEnabled: tenants.portalEnabled,
    whatsappNumbersLimit: tenants.whatsappNumbersLimit,
    copilotEnabled: tenants.copilotEnabled,
    createdAt: tenants.createdAt,
    updatedAt: tenants.updatedAt,
    cProperties: countsSelect.properties,
    cActiveProperties: countsSelect.activeProperties,
    cLeads: countsSelect.leads,
    cUsers: countsSelect.users,
  }
}

export async function listTenants(tx: Tx, q: PlatformTenantListQuery) {
  const conds: SQL[] = []
  if (q.status) conds.push(eq(tenants.status, q.status))
  if (q.q) {
    const p = `%${escapeLike(q.q)}%`
    const s = or(
      ilike(tenants.name, p),
      ilike(tenants.slug, p),
      ilike(sql`coalesce(${tenants.publicSettings} ->> 'city', '')`, p),
    )
    if (s) conds.push(s)
  }
  const where = and(...conds)
  const [rows, totals] = await Promise.all([
    tx
      .select(tenantColumns())
      .from(tenants)
      .where(where)
      .orderBy(tenants.name, tenants.id)
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(tenants).where(where),
  ])
  return { rows: withCounts(rows), total: totals[0]?.n ?? 0 }
}

export async function findTenant(tx: Tx, id: string): Promise<TenantWithCounts | null> {
  const rows = await tx.select(tenantColumns()).from(tenants).where(eq(tenants.id, id)).limit(1)
  return withCounts(rows)[0] ?? null
}

export async function updateTenant(
  tx: Tx,
  id: string,
  values: Partial<typeof tenants.$inferInsert>,
) {
  const [row] = await tx.update(tenants).set(values).where(eq(tenants.id, id)).returning()
  return row ?? null
}

export async function tenantAdmins(tx: Tx, tenantId: string) {
  return tx
    .select({
      id: users.id,
      fullName: users.fullName,
      email: users.email,
      avatarUrl: users.avatarUrl,
      isActive: users.isActive,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, 'admin')))
    .orderBy(users.createdAt)
}

export async function tenantStatusCounts(tx: Tx) {
  const [row] = await tx
    .select({
      total: count(),
      active: sql<number>`count(*) filter (where ${tenants.status} = 'active')::int`,
      suspended: sql<number>`count(*) filter (where ${tenants.status} = 'suspended')::int`,
      inPortal: sql<number>`count(*) filter (where ${tenants.status} = 'active' and ${tenants.portalEnabled} and coalesce((${tenants.publicSettings} ->> 'catalog_enabled')::boolean, true))::int`,
    })
    .from(tenants)
  return {
    total: Number(row?.total ?? 0),
    active: Number(row?.active ?? 0),
    suspended: Number(row?.suspended ?? 0),
    inPortal: Number(row?.inPortal ?? 0),
  }
}

// --- Auditoría ------------------------------------------------------------------------------

export async function listPlatformAudit(tx: Tx, q: PlatformAuditQuery) {
  const conds: SQL[] = [eq(auditLog.actorType, 'platform')]
  if (q.tenantId) conds.push(eq(auditLog.tenantId, q.tenantId))
  if (q.action) {
    conds.push(
      q.action.endsWith('.')
        ? like(auditLog.action, `${escapeLike(q.action)}%`)
        : eq(auditLog.action, q.action),
    )
  }
  const where = and(...conds)
  const [rows, totals] = await Promise.all([
    tx
      .select({
        id: auditLog.id,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        diff: auditLog.diff,
        createdAt: auditLog.createdAt,
        tenantId: auditLog.tenantId,
        tenantName: tenants.name,
        actorId: auditLog.actorUserId,
        actorName: user.name,
        actorImage: user.image,
        requestId: partnerRequests.id,
        requestCompany: partnerRequests.companyName,
      })
      .from(auditLog)
      .leftJoin(tenants, eq(tenants.id, auditLog.tenantId))
      .leftJoin(user, eq(user.id, auditLog.actorUserId))
      .leftJoin(
        partnerRequests,
        and(
          eq(auditLog.entity, 'partner_request'),
          eq(sql`${partnerRequests.id}::text`, auditLog.entityId),
        ),
      )
      .where(where)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(auditLog).where(where),
  ])
  return { rows, total: totals[0]?.n ?? 0 }
}
