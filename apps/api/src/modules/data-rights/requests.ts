import {
  bogotaDate,
  type DataRequest,
  type DataRequestChannel,
  type DataRequestCloseInput,
  type DataRequestCreateInput,
  type DataRequestExtendInput,
  type DataRequestKind,
  type DataRequestListQuery,
  type DataRequestTopic,
  dataRequestDueOn,
  type LeadStatus,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import { and, asc, count, desc, eq, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { dataSubjectRequests, leads } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import { leadIdentities } from './contact-hash'
import { upsertExclusion } from './exclusion'
import { type DataRequestRow, toDataRequest } from './requests-sql'
import { recordRevocation } from './revocation'

/*
 * Solicitudes de los titulares: consultas y reclamos con vencimiento en días hábiles
 * colombianos (Ley 1581 arts. 14–15). Lectura: cualquier rol; registrar, prorrogar y cerrar:
 * admin/agent (RLS igual). Registrar una revocatoria desde el panel además deja la evidencia
 * (`revocation`, canal panel) y excluye el contacto (el asistente deja de escribirle).
 */

const NOT_FOUND = 'Solicitud'

export interface NewDataRequest {
  tenantId: string
  leadId: string
  kind: DataRequestKind
  topic: DataRequestTopic
  channel: DataRequestChannel
  origin: 'panel' | 'chat'
  receivedOn: string
  notes?: string | null
  escalationId?: string | null
  createdBy?: string | null
}

/** Inserta una solicitud con su vencimiento legal (sin prórroga). */
export async function insertDataRequest(tx: Tx, r: NewDataRequest): Promise<DataRequestRow> {
  const [row] = await tx
    .insert(dataSubjectRequests)
    .values({
      tenantId: r.tenantId,
      leadId: r.leadId,
      subjectRef: r.leadId,
      kind: r.kind,
      topic: r.topic,
      channel: r.channel,
      origin: r.origin,
      receivedOn: r.receivedOn,
      dueOn: dataRequestDueOn(r.kind, r.receivedOn),
      notes: r.notes ?? null,
      escalationId: r.escalationId ?? null,
      createdBy: r.createdBy ?? null,
    })
    .returning()
  if (!row) throw new Error('No se pudo registrar la solicitud')
  return row
}

/** Solicitud abierta del mismo tema para el lead (para no duplicar las del chat). */
export async function openRequestFor(tx: Tx, leadId: string, topic: DataRequestTopic) {
  const [row] = await tx
    .select()
    .from(dataSubjectRequests)
    .where(
      and(
        eq(dataSubjectRequests.leadId, leadId),
        eq(dataSubjectRequests.topic, topic),
        eq(dataSubjectRequests.status, 'open'),
      ),
    )
    .limit(1)
  return row ?? null
}

async function findLead(tx: Tx, id: string) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, id))
  if (!lead) throw errors.notFound('Lead')
  return lead
}

async function publishLead(tx: Tx, tenantId: string, leadId: string | null) {
  if (!leadId) return
  const [l] = await tx.select({ status: leads.status }).from(leads).where(eq(leads.id, leadId))
  if (l)
    await publishEvent(tx, tenantId, 'lead.updated', {
      id: leadId,
      status: l.status as LeadStatus,
    })
}

export async function listLeadRequests(scope: Scope, leadId: string): Promise<DataRequest[]> {
  return scope.db.read(async (tx) => {
    await findLead(tx, leadId)
    const rows = await tx
      .select()
      .from(dataSubjectRequests)
      .where(eq(dataSubjectRequests.leadId, leadId))
      .orderBy(desc(dataSubjectRequests.createdAt), desc(dataSubjectRequests.id))
      .limit(100)
    return rows.map((r) => toDataRequest(r))
  })
}

export async function listRequests(
  scope: Scope,
  q: DataRequestListQuery,
): Promise<Paginated<DataRequest>> {
  const conds: SQL[] = []
  if (q.status) conds.push(eq(dataSubjectRequests.status, q.status))
  if (q.kind) conds.push(eq(dataSubjectRequests.kind, q.kind))
  const where = and(...conds)
  const { rows, total } = await scope.db.read(async (tx) => {
    const [items, totals] = await Promise.all([
      tx
        .select()
        .from(dataSubjectRequests)
        .where(where)
        // Abiertas primero (por vencimiento), luego las cerradas más recientes.
        .orderBy(
          sql`(${dataSubjectRequests.status} = 'open') desc`,
          asc(dataSubjectRequests.dueOn),
          desc(dataSubjectRequests.createdAt),
          desc(dataSubjectRequests.id),
        )
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      tx.select({ n: count() }).from(dataSubjectRequests).where(where),
    ])
    return { rows: items, total: totals[0]?.n ?? 0 }
  })
  return paginated(
    rows.map((r) => toDataRequest(r)),
    total,
    q,
  )
}

export async function createRequest(
  scope: Scope,
  leadId: string,
  input: DataRequestCreateInput,
  hashKeys: readonly Buffer[],
): Promise<DataRequest> {
  const tenantId = scope.auth.tenant.id
  const today = bogotaDate(new Date())
  const receivedOn = input.receivedOn ?? today
  if (receivedOn > today) {
    throw errors.validation('La fecha de recibo no puede ser futura', [
      { path: ['receivedOn'], message: 'No puede ser posterior a hoy' },
    ])
  }
  return scope.db.run(async (tx) => {
    const lead = await findLead(tx, leadId)
    const row = await insertDataRequest(tx, {
      tenantId,
      leadId,
      kind: input.kind,
      topic: input.topic,
      channel: input.channel,
      origin: 'panel',
      receivedOn,
      notes: input.notes ?? null,
      createdBy: scope.auth.userId,
    })
    if (input.topic === 'revocation') {
      await recordRevocation(tx, {
        tenantId,
        leadId,
        channel: 'panel',
        declaredBy: scope.auth.userId,
      })
      for (const identity of leadIdentities(lead)) {
        await upsertExclusion(tx, {
          tenantId,
          identity,
          keys: hashKeys,
          source: 'revocation',
          name: lead.name,
          reason: `Revocó la autorización de datos (registrada en el panel el ${today})`,
          createdBy: scope.auth.userId,
        })
      }
    }
    await audit(tx, scope, {
      action: 'data_request.created',
      entity: 'data_request',
      entityId: row.id,
      diff: { leadId, kind: row.kind, topic: row.topic, receivedOn, dueOn: row.dueOn },
    })
    await publishLead(tx, tenantId, leadId)
    return toDataRequest(row)
  })
}

async function findOpen(tx: Tx, id: string) {
  const [row] = await tx
    .select()
    .from(dataSubjectRequests)
    .where(eq(dataSubjectRequests.id, id))
    .for('update')
  if (!row) throw errors.notFound(NOT_FOUND)
  if (row.status !== 'open') throw errors.conflict('La solicitud ya está cerrada')
  return row
}

/** Prórroga legal (consulta +5, reclamo +8 días hábiles), una sola vez y con motivo. */
export async function extendRequest(
  scope: Scope,
  id: string,
  input: DataRequestExtendInput,
): Promise<DataRequest> {
  return scope.db.run(async (tx) => {
    const row = await findOpen(tx, id)
    if (row.extendedAt) throw errors.conflict('La solicitud ya tuvo su prórroga')
    const kind = row.kind as DataRequestKind
    const [updated] = await tx
      .update(dataSubjectRequests)
      .set({
        extendedAt: new Date(),
        extensionReason: input.reason,
        dueOn: dataRequestDueOn(kind, row.receivedOn, true),
      })
      .where(eq(dataSubjectRequests.id, id))
      .returning()
    if (!updated) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'data_request.extended',
      entity: 'data_request',
      entityId: id,
      diff: { dueOn: { from: row.dueOn, to: updated.dueOn } },
    })
    await publishLead(tx, scope.auth.tenant.id, row.leadId)
    return toDataRequest(updated)
  })
}

export async function closeRequest(
  scope: Scope,
  id: string,
  input: DataRequestCloseInput,
): Promise<DataRequest> {
  return scope.db.run(async (tx) => {
    await findOpen(tx, id)
    const [updated] = await tx
      .update(dataSubjectRequests)
      .set({
        status: 'closed',
        closedAt: new Date(),
        closedBy: scope.auth.userId,
        resolution: input.resolution,
      })
      .where(eq(dataSubjectRequests.id, id))
      .returning()
    if (!updated) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'data_request.closed',
      entity: 'data_request',
      entityId: id,
      diff: { status: { from: 'open', to: 'closed' } },
    })
    await publishLead(tx, scope.auth.tenant.id, updated.leadId)
    return toDataRequest(updated)
  })
}
