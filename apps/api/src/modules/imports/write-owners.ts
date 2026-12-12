import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { owners } from '../../db/schema'
import type { PlannedRow } from './plan'
import type { OwnerRowData } from './rows-entities'
import {
  type BatchOutcome,
  emptyOutcome,
  inSavepoint,
  insertWithFallback,
  pickProvided,
  type WriteContext,
} from './write-common'

/*
 * Propietarios importados: mismas columnas que el alta manual (`owners/service.ts`).
 * Duplicado = mismo celular (único por inmobiliaria). Sin disponibilidad horaria: se carga
 * después en la ficha del propietario.
 */

type Insert = typeof owners.$inferInsert

export async function writeOwners(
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
    const d = (p.data as OwnerRowData).input
    if (p.kind === 'existing') {
      if (ctx.duplicateMode === 'skip') {
        out.skipped++
        continue
      }
      const changes = pickProvided(d, p.provided)
      const values: Partial<Insert> = {}
      if (changes.name !== undefined) values.name = changes.name
      if (changes.email !== undefined) values.email = changes.email ?? null
      if (changes.contactPhones !== undefined) values.contactPhones = changes.contactPhones
      if (changes.contactPreference !== undefined) {
        values.contactPreference = [...new Set(changes.contactPreference)]
      }
      if (changes.availabilityNotes !== undefined) {
        values.availabilityNotes = changes.availabilityNotes ?? null
      }
      if (changes.requiresVisitApproval !== undefined) {
        values.requiresVisitApproval = changes.requiresVisitApproval
      }
      if (Object.keys(values).length === 0) {
        out.skipped++
        continue
      }
      const id = p.existingId as string
      const done = await inSavepoint(
        tx,
        p.row,
        (sp) => sp.update(owners).set(values).where(eq(owners.id, id)).returning({ id: owners.id }),
        out.rejected,
      )
      if (done?.[0]) out.updated.push(id)
      continue
    }
    toCreate.push({
      row: p.row,
      values: {
        tenantId: ctx.tenantId,
        name: d.name,
        phone: d.phone,
        email: d.email ?? null,
        contactPhones: d.contactPhones,
        contactPreference: [...new Set(d.contactPreference)],
        availabilityNotes: d.availabilityNotes ?? null,
        requiresVisitApproval: d.requiresVisitApproval,
      },
    })
  }
  const created = await insertWithFallback(tx, toCreate, (sp, values) =>
    sp.insert(owners).values(values).returning({ id: owners.id }),
  )
  out.rejected.push(...created.rejected)
  for (const item of toCreate) {
    const id = created.ids.get(item.row)
    if (id) out.created.push(id)
  }
  return out
}
