import { CONSENT_TEXTS, LEGAL_DOCUMENTS, type LeadStatus } from '@inmobiliaria/contracts'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { consentRecords, leads } from '../../db/schema'
import { consentTextSha256 } from '../consents/record'
import { autoQualify } from '../leads/score'
import type { PlannedRow } from './plan'
import type { LeadRowData } from './rows-entities'
import {
  type BatchOutcome,
  emptyOutcome,
  inSavepoint,
  insertWithFallback,
  pickProvided,
  type WriteContext,
} from './write-common'

/*
 * Leads importados. Mismas columnas que el alta manual (`leads/service`). Ley 1581: quien
 * confirmó la importación DECLARÓ tener la autorización de cada titular (el mismo texto del alta
 * manual, `panel-registro`); queda UNA evidencia por lead creado o actualizado en
 * `consent_records` (canal `import`, usuario, fecha, IP de quien declaró). Los contactos
 * excluidos o con revocatoria ya llegan rechazados desde el plan. Sin eventos por lead
 * (`lead.created` / webhooks): ver docs/arquitectura/IMPORTACION.md.
 */

type Insert = typeof leads.$inferInsert

/** Evidencia de la declaración para cada lead (en bloque, misma transacción). */
async function recordEvidence(tx: Tx, ctx: WriteContext, leadIds: string[]) {
  if (leadIds.length === 0) return
  const text = CONSENT_TEXTS.manual_entry
  const sha = consentTextSha256('manual_entry')
  const documentVersion = LEGAL_DOCUMENTS[text.document].version
  await tx.insert(consentRecords).values(
    leadIds.map((id) => ({
      tenantId: ctx.tenantId,
      subjectType: 'lead',
      subjectId: id,
      purpose: 'manual_entry',
      channel: 'import',
      consentVersion: text.version,
      textSha256: sha,
      document: text.document,
      documentVersion,
      ip: ctx.declaredIp,
      declaredBy: ctx.userId,
    })),
  )
}

function updateValues(row: Extract<PlannedRow, { kind: 'create' | 'existing' }>): Partial<Insert> {
  const d = row.data as LeadRowData
  const c = pickProvided(d.input, row.provided)
  const values: Partial<Insert> = {}
  if (c.name !== undefined) {
    values.name = c.name ?? null
    values.nameSource = c.name ? 'import' : null
  }
  if (c.email !== undefined) values.email = c.email ?? null
  if (c.status !== undefined) values.status = c.status
  if (c.score !== undefined) values.score = c.score
  if (c.source !== undefined) values.source = c.source
  if (c.notes !== undefined) values.notes = c.notes ?? null
  if (c.tags !== undefined) values.tags = [...new Set(c.tags)]
  if (c.preferences !== undefined) values.preferences = c.preferences
  if (row.refId) values.assignedTo = row.refId
  return values
}

export async function writeLeads(
  tx: Tx,
  ctx: WriteContext,
  planned: PlannedRow[],
): Promise<BatchOutcome> {
  const out = emptyOutcome()
  const toCreate: { row: number; values: Insert }[] = []
  for (const p of planned) {
    if (p.kind === 'reject') {
      out.rejected.push(...p.errors)
      continue
    }
    if (p.kind === 'existing') {
      if (ctx.duplicateMode === 'skip') {
        out.skipped++
        continue
      }
      // si era un CONTACTO (el equipo le escribió y no había respondido), importarlo lo
      // registra como lead (desde ahora); si ya era lead, no cambia.
      const values = {
        ...updateValues(p),
        leadSince: sql`coalesce(${leads.leadSince}, now())`,
        createdAt: sql`case when ${leads.leadSince} is null then now() else ${leads.createdAt} end`,
      }
      const id = p.existingId as string
      const done = await inSavepoint(
        tx,
        p.row,
        (sp) => sp.update(leads).set(values).where(eq(leads.id, id)).returning({ id: leads.id }),
        out.rejected,
      )
      if (done?.[0]) out.updated.push(id)
      continue
    }
    const d = (p.data as LeadRowData).input
    const status = d.status !== 'new' ? d.status : (autoQualify('new', d.score, undefined) ?? 'new')
    toCreate.push({
      row: p.row,
      values: {
        tenantId: ctx.tenantId,
        phone: d.phone,
        name: d.name ?? null,
        nameSource: d.name ? 'import' : null,
        email: d.email ?? null,
        status: status as LeadStatus,
        score: d.score,
        source: d.source,
        assignedTo: p.refId,
        notes: d.notes ?? null,
        tags: [...new Set(d.tags)],
        preferences: d.preferences,
      },
    })
  }
  const created = await insertWithFallback(tx, toCreate, (sp, values) =>
    sp.insert(leads).values(values).returning({ id: leads.id }),
  )
  out.rejected.push(...created.rejected)
  for (const item of toCreate) {
    const id = created.ids.get(item.row)
    if (id) out.created.push(id)
  }
  await recordEvidence(tx, ctx, [...out.created, ...out.updated])
  return out
}
