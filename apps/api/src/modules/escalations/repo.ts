import {
  type EscalationHistoryEntry,
  type EscalationListQuery,
  INFORMATIONAL_ESCALATION_REASONS,
} from '@inmobiliaria/contracts'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { matchesSearch, searchColumn } from '../../db/ops/text-search'
import {
  conversations,
  escalationAttachments,
  escalations,
  leads,
  messages,
  owners,
  properties,
  users,
} from '../../db/schema'
import { avatarVersionExpr, leadAvatarPath } from '../inbox/avatar-url'
import { contactConversation, withLead } from '../messaging/conversation-kind'

/*
 * Repositorio de escalaciones: solo acceso a datos. `tx` viene de `withTenant` (RLS filtra
 * por tenant); en inserciones el servicio pone `tenantId` desde la sesión.
 */

export type EscalationRow = typeof escalations.$inferSelect
export type EscalationInsert = typeof escalations.$inferInsert
export type AttachmentRow = typeof escalationAttachments.$inferSelect

export interface LeadRef {
  id: string
  name: string | null
  phone: string | null
  avatarUrl: string | null
}
export interface PropertyRef {
  id: string
  title: string
  address: string | null
  propertyCode: string | null
}
export interface UserRefRow {
  id: string
  fullName: string
  avatarUrl: string | null
}

export type EscalationListRow = EscalationRow & {
  lead: LeadRef | null
  property: PropertyRef | null
  assignedUser: UserRefRow | null
  attachmentsCount: number
}

const attachmentsCount = sql<number>`(select count(*)::int from ${escalationAttachments} ea where ea.escalation_id = ${escalations.id})`

const PRIORITY_RANK = sql`case ${escalations.priority} when 'critical' then 3 when 'high' then 2 else 1 end`

function filters(q: EscalationListQuery, userId: string): SQL | undefined {
  const conds: (SQL | undefined)[] = []
  if (q.status?.length) conds.push(inArray(escalations.status, q.status))
  if (q.priority) conds.push(eq(escalations.priority, q.priority))
  if (q.assignedTo === 'me') conds.push(eq(escalations.assignedTo, userId))
  else if (q.assignedTo === 'unassigned') conds.push(isNull(escalations.assignedTo))
  else if (q.assignedTo) conds.push(eq(escalations.assignedTo, q.assignedTo))
  if (q.problemCategory) conds.push(eq(escalations.problemCategory, q.problemCategory))
  if (q.origin) conds.push(eq(escalations.origin, q.origin))
  if (q.propertyId) conds.push(eq(escalations.propertyId, q.propertyId))
  if (q.leadId) conds.push(eq(escalations.leadId, q.leadId))
  if (q.dateFrom) conds.push(gte(escalations.createdAt, new Date(q.dateFrom)))
  if (q.dateTo) conds.push(lte(escalations.createdAt, new Date(q.dateTo)))
  if (q.search) {
    // Ticket, motivo y quien reporta (`escalations.search_text`) o el lead
    // (`leads.search_text`: nombre, correo, teléfono y @usuario), ya normalizados: sin tildes ni
    // mayúsculas y sin unaccent por fila.
    conds.push(matchesSearch([searchColumn(escalations), searchColumn(leads)], q.search))
  }
  return and(...conds.filter((c): c is SQL => c !== undefined))
}

function listSelect(tx: Tx) {
  return tx
    .select({
      e: escalations,
      leadId: leads.id,
      leadName: leads.name,
      leadPhone: leads.phone,
      leadAvatar: avatarVersionExpr,
      propId: properties.id,
      propTitle: properties.title,
      propAddress: properties.address,
      propCode: properties.propertyCode,
      userId: users.id,
      userName: users.fullName,
      userAvatar: users.avatarUrl,
      attachmentsCount,
    })
    .from(escalations)
    .leftJoin(leads, eq(leads.id, escalations.leadId))
    .leftJoin(properties, eq(properties.id, escalations.propertyId))
    .leftJoin(users, eq(users.id, escalations.assignedTo))
}

type ListSelectRow = Awaited<ReturnType<ReturnType<typeof listSelect>['execute']>>[number]

function toListRow(r: ListSelectRow): EscalationListRow {
  return {
    ...r.e,
    lead: r.leadId
      ? {
          id: r.leadId,
          name: r.leadName,
          phone: r.leadPhone ?? null,
          avatarUrl: r.leadAvatar ? leadAvatarPath(r.leadId, 'thumb', r.leadAvatar) : null,
        }
      : null,
    property: r.propId
      ? {
          id: r.propId,
          title: r.propTitle ?? '',
          address: r.propAddress ?? null,
          propertyCode: r.propCode ?? null,
        }
      : null,
    assignedUser: r.userId
      ? { id: r.userId, fullName: r.userName ?? '', avatarUrl: r.userAvatar ?? null }
      : null,
    attachmentsCount: r.attachmentsCount,
  }
}

export async function list(
  tx: Tx,
  q: EscalationListQuery,
  userId: string,
): Promise<{ rows: EscalationListRow[]; total: number }> {
  const where = filters(q, userId)
  const dir = q.order === 'asc' ? asc : desc
  const order =
    q.sort === 'priority'
      ? [dir(PRIORITY_RANK), desc(escalations.createdAt), dir(escalations.id)]
      : [
          dir(q.sort === 'updatedAt' ? escalations.updatedAt : escalations.createdAt),
          dir(escalations.id),
        ]
  const [rows, totals] = await Promise.all([
    listSelect(tx)
      .where(where)
      .orderBy(...order)
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx
      .select({ n: count() })
      .from(escalations)
      .leftJoin(leads, eq(leads.id, escalations.leadId))
      .where(where),
  ])
  return { rows: rows.map(toListRow), total: totals[0]?.n ?? 0 }
}

export async function findListRow(tx: Tx, id: string): Promise<EscalationListRow | null> {
  const [row] = await listSelect(tx).where(eq(escalations.id, id)).limit(1)
  return row ? toListRow(row) : null
}

export async function findById(
  tx: Tx,
  id: string,
  forUpdate = false,
): Promise<EscalationRow | null> {
  const q = tx.select().from(escalations).where(eq(escalations.id, id)).limit(1)
  const [row] = forUpdate ? await q.for('update') : await q
  return row ?? null
}

/** Escalación abierta (open|in_progress) del lead con el mismo motivo (deduplicación). */
export async function findOpenDuplicate(
  tx: Tx,
  leadId: string,
  reason: string,
): Promise<EscalationRow | null> {
  const [row] = await tx
    .select()
    .from(escalations)
    .where(
      and(
        eq(escalations.leadId, leadId),
        eq(escalations.reason, reason),
        inArray(escalations.status, ['open', 'in_progress']),
      ),
    )
    .limit(1)
    .for('update')
  return row ?? null
}

export async function insert(tx: Tx, values: EscalationInsert): Promise<EscalationRow> {
  const [row] = await tx.insert(escalations).values(values).returning()
  if (!row) throw new Error('No se pudo crear la escalación')
  return row
}

/** Actualiza columnas y agrega entradas al historial (`history || [...]`) en una sola sentencia. */
export async function update(
  tx: Tx,
  id: string,
  values: Partial<EscalationInsert>,
  historyEntries: EscalationHistoryEntry[] = [],
): Promise<EscalationRow | null> {
  const set: Record<string, unknown> = { ...values }
  if (historyEntries.length) {
    set.history = sql`${escalations.history} || ${JSON.stringify(historyEntries)}::jsonb`
  }
  const [row] = await tx
    .update(escalations)
    .set(set as Partial<EscalationInsert>)
    .where(eq(escalations.id, id))
    .returning()
  return row ?? null
}

export async function detailRefs(tx: Tx, e: EscalationRow) {
  // Fotos de quienes actuaron en el historial: una consulta por detalle.
  const actorIds = [
    ...new Set(
      (Array.isArray(e.history) ? (e.history as { by?: unknown }[]) : [])
        .map((h) => h?.by)
        .filter((v): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)),
    ),
  ]
  const actorRows = actorIds.length
    ? await tx
        .select({ id: users.id, avatarUrl: users.avatarUrl })
        .from(users)
        .where(inArray(users.id, actorIds))
    : []
  const actorAvatars = new Map(actorRows.map((u) => [u.id, u.avatarUrl]))
  const [lead] = e.leadId
    ? await tx
        .select({
          id: leads.id,
          name: leads.name,
          phone: leads.phone,
          email: leads.email,
          preferences: leads.preferences,
        })
        .from(leads)
        .where(eq(leads.id, e.leadId))
        .limit(1)
    : []
  const [provider] = e.providerId
    ? await tx
        .select({ id: owners.id, name: owners.name, phone: owners.phone })
        .from(owners)
        .where(eq(owners.id, e.providerId))
        .limit(1)
    : []
  // Conversación: la de la escalación o, si no tiene, la más reciente del lead.
  const convWhere = e.conversationId
    ? eq(conversations.id, e.conversationId)
    : e.leadId
      ? eq(conversations.leadId, e.leadId)
      : null
  const [conversation] = convWhere
    ? await tx
        .select({
          id: conversations.id,
          status: conversations.status,
          botPaused: conversations.botPaused,
        })
        .from(conversations)
        .where(convWhere)
        .orderBy(desc(conversations.updatedAt), desc(conversations.id))
        .limit(1)
    : []
  const attachments = await listAttachments(tx, e.id)
  const recent = conversation
    ? await tx
        .select({
          id: messages.id,
          role: messages.role,
          content: messages.content,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(eq(messages.conversationId, conversation.id))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(20)
    : []
  return {
    actorAvatars,
    lead: lead ?? null,
    provider: provider ?? null,
    conversation: conversation ?? null,
    attachments,
    recentMessages: recent.reverse(),
  }
}

export async function listAttachments(tx: Tx, escalationId: string): Promise<AttachmentRow[]> {
  return tx
    .select()
    .from(escalationAttachments)
    .where(eq(escalationAttachments.escalationId, escalationId))
    .orderBy(asc(escalationAttachments.createdAt), asc(escalationAttachments.id))
}

export async function insertAttachment(
  tx: Tx,
  values: typeof escalationAttachments.$inferInsert,
): Promise<AttachmentRow> {
  const [row] = await tx.insert(escalationAttachments).values(values).returning()
  if (!row) throw new Error('No se pudo guardar el adjunto')
  return row
}

export async function deleteAttachment(
  tx: Tx,
  escalationId: string,
  attachmentId: string,
): Promise<AttachmentRow | null> {
  const [row] = await tx
    .delete(escalationAttachments)
    .where(
      and(
        eq(escalationAttachments.id, attachmentId),
        eq(escalationAttachments.escalationId, escalationId),
      ),
    )
    .returning()
  return row ?? null
}

/** ¿Otro adjunto sigue usando la URL? (no borrar archivos compartidos). */
/**
 * ¿Otro adjunto o un mensaje de WhatsApp siguen usando el archivo? (E-1: las fotos que llegan
 * por WhatsApp se adjuntan sin copiarse; quitar el adjunto no debe borrar la foto del chat.)
 */
export async function attachmentUrlInUse(tx: Tx, url: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: escalationAttachments.id })
    .from(escalationAttachments)
    .where(eq(escalationAttachments.fileUrl, url))
    .limit(1)
  if (row) return true
  const [msg] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.mediaUrl, url))
    .limit(1)
  return Boolean(msg)
}

// --- Referencias (validación de pertenencia al tenant vía RLS) ---

export async function leadById(tx: Tx, id: string) {
  const [row] = await tx
    .select({ id: leads.id, name: leads.name, phone: leads.phone })
    .from(leads)
    .where(eq(leads.id, id))
    .limit(1)
  return row ?? null
}

export async function conversationById(tx: Tx, id: string) {
  const [row] = await tx
    .select({ id: conversations.id, leadId: conversations.leadId, status: conversations.status })
    .from(conversations)
    .where(eq(conversations.id, id))
    .limit(1)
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

export async function ownerExists(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx.select({ id: owners.id }).from(owners).where(eq(owners.id, id)).limit(1)
  return Boolean(row)
}

/** Usuario admin/agent ACTIVO del tenant (asignable). */
export async function activeAdvisor(tx: Tx, id: string) {
  const [row] = await tx
    .select({ id: users.id, fullName: users.fullName })
    .from(users)
    .where(and(eq(users.id, id), eq(users.isActive, true), inArray(users.role, ['admin', 'agent'])))
    .limit(1)
  return row ?? null
}

export async function markConversationEscalated(tx: Tx, conversationId: string) {
  const [row] = await tx
    .update(conversations)
    .set({ status: 'escalated' })
    .where(and(eq(conversations.id, conversationId), contactConversation))
    .returning({
      id: conversations.id,
      leadId: conversations.leadId,
      status: conversations.status,
      botPaused: conversations.botPaused,
    })
  return withLead(row)
}

/**
 * quita «escalado» de la conversación al resolver, salvo que quede abierta otra escalación
 * de traspaso del mismo lead. No toca la pausa del Empleado IA.
 */
export async function clearEscalatedStatus(tx: Tx, conversationId: string, exceptId: string) {
  const [found] = await tx
    .select({ id: conversations.id, leadId: conversations.leadId, status: conversations.status })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  const conv = withLead(found)
  if (!conv) return null
  if (conv.status !== 'escalated') return null
  const [other] = await tx
    .select({ id: escalations.id })
    .from(escalations)
    .where(
      and(
        eq(escalations.leadId, conv.leadId),
        inArray(escalations.status, ['open', 'in_progress']),
        ne(escalations.id, exceptId),
        notInArray(escalations.reason, [...INFORMATIONAL_ESCALATION_REASONS]),
      ),
    )
    .limit(1)
  if (other) return null
  const [row] = await tx
    .update(conversations)
    .set({ status: 'active' })
    .where(and(eq(conversations.id, conversationId), contactConversation))
    .returning({
      id: conversations.id,
      leadId: conversations.leadId,
      status: conversations.status,
      botPaused: conversations.botPaused,
    })
  return withLead(row)
}

/** Reactiva el bot de la conversación (y la devuelve a `active` si estaba escalada). */
export async function unpauseConversation(tx: Tx, conversationId: string) {
  const [row] = await tx
    .update(conversations)
    .set({
      botPaused: false,
      botPausedAt: null,
      botPausedReason: null,
      status: sql`case when ${conversations.status} = 'escalated' then 'active' else ${conversations.status} end`,
    })
    .where(and(eq(conversations.id, conversationId), contactConversation))
    .returning({
      id: conversations.id,
      leadId: conversations.leadId,
      status: conversations.status,
      botPaused: conversations.botPaused,
    })
  return withLead(row)
}
