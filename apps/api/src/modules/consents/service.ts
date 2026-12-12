import {
  CONSENT_PURPOSE_EVENT,
  type ConsentChannel,
  type ConsentListQuery,
  type ConsentPurpose,
  type ConsentRecord,
  type ConsentSubjectType,
  type LegalDocumentKey,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import { and, count, desc, eq, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { consentRecords, leads } from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { leadConsentsWhere } from './subjects'

/*
 * Consulta de la evidencia de autorizaciones. Solo lectura y siempre con RLS (la
 * inmobiliaria ve solo las suyas; las de la plataforma, sin tenant, nunca). La IP y el
 * navegador se ocultan a solo lectura en la redacción de la respuesta (FIELD_POLICY de leads).
 */

type Row = typeof consentRecords.$inferSelect

export function toConsentRecord(r: Row): ConsentRecord {
  return {
    id: r.id,
    subjectType: r.subjectType as ConsentSubjectType,
    subjectId: r.subjectId,
    purpose: r.purpose as ConsentPurpose,
    event: CONSENT_PURPOSE_EVENT[r.purpose as ConsentPurpose] ?? 'granted',
    channel: r.channel as ConsentChannel,
    consentVersion: r.consentVersion,
    textSha256: r.textSha256,
    document: r.document as LegalDocumentKey,
    documentVersion: r.documentVersion,
    propertyId: r.propertyId,
    ip: r.ip,
    userAgent: r.userAgent,
    declaredBy: r.declaredBy,
    createdAt: r.createdAt.toISOString(),
  }
}

/**
 * Autorizaciones de un lead (`GET /v1/leads/:id/consents`), con las de los clientes que se le
 * unieron; lead ajeno o inexistente → 404.
 */
export async function listLeadConsents(scope: Scope, leadId: string): Promise<ConsentRecord[]> {
  return scope.db.read(async (tx) => {
    const [lead] = await tx.select({ id: leads.id }).from(leads).where(eq(leads.id, leadId))
    if (!lead) throw errors.notFound('Lead')
    const rows = await tx
      .select()
      .from(consentRecords)
      .where(leadConsentsWhere(leadId))
      .orderBy(desc(consentRecords.createdAt), desc(consentRecords.id))
      .limit(100)
    return rows.map(toConsentRecord)
  })
}

function filters(q: ConsentListQuery): SQL | undefined {
  const conds: SQL[] = []
  if (q.subjectType) conds.push(eq(consentRecords.subjectType, q.subjectType))
  if (q.subjectId) conds.push(eq(consentRecords.subjectId, q.subjectId))
  if (q.purpose) conds.push(eq(consentRecords.purpose, q.purpose))
  return and(...conds)
}

async function list(tx: Tx, q: ConsentListQuery) {
  const where = filters(q)
  const [rows, totals] = await Promise.all([
    tx
      .select()
      .from(consentRecords)
      .where(where)
      .orderBy(desc(consentRecords.createdAt), desc(consentRecords.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(consentRecords).where(where),
  ])
  return { rows, total: totals[0]?.n ?? 0 }
}

/** Todas las autorizaciones del tenant (`GET /v1/consents`, solo admin). */
export async function listConsents(
  scope: Scope,
  q: ConsentListQuery,
): Promise<Paginated<ConsentRecord>> {
  const { rows, total } = await scope.db.read((tx) => list(tx, q))
  return paginated(rows.map(toConsentRecord), total, q)
}
