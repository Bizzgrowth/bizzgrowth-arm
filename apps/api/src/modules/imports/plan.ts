import type { ImportEntity, ImportMapping, ImportRowError } from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import {
  advisorsByEmail,
  EXCLUSION_REASON,
  excludedPhones,
  leadsByContact,
  loadPropertyIndex,
  ownersByPhone,
} from './existing'
import {
  buildLeadRow,
  buildOwnerRow,
  buildPropertyRow,
  type LeadRowData,
  type OwnerRowData,
  type PropertyRowData,
  type RowResult,
} from './rows-entities'

/*
 * Plan de cada fila: rechazada (con motivo), nueva o duplicada de algo que ya existe. Lo
 * comparten la vista previa (todas las filas de una vez) y el trabajo (lote a lote), así la
 * vista previa anticipa exactamente lo que hará la importación.
 */

export type EntityRowData = PropertyRowData | OwnerRowData | LeadRowData

export type PlannedRow =
  | { kind: 'reject'; row: number; errors: ImportRowError[] }
  | {
      kind: 'create' | 'existing'
      row: number
      data: EntityRowData
      provided: ReadonlySet<string>
      /** Id existente (duplicado) o null. */
      existingId: string | null
      /** Referencias resueltas: propietario (propiedades) o asesor (leads). */
      refId: string | null
    }

export interface FileRow {
  row: number
  cells: string[]
}

type Built = RowResult<EntityRowData>

/** Convierte y valida todas las filas con el contrato de su entidad. */
export function buildRows(entity: ImportEntity, mapping: ImportMapping, rows: FileRow[]): Built[] {
  const build =
    entity === 'properties' ? buildPropertyRow : entity === 'owners' ? buildOwnerRow : buildLeadRow
  return rows.map((r) => build(mapping, r.row, r.cells) as Built)
}

/** Claves de duplicado de una fila válida (en el archivo y contra la base). */
function keysOf(entity: ImportEntity, data: EntityRowData): string[] {
  if (entity === 'properties') {
    const key = (data as PropertyRowData).key
    return key ? [key] : []
  }
  if (entity === 'owners') return [`phone:${(data as OwnerRowData).key}`]
  const lead = data as LeadRowData
  return [`phone:${lead.phoneKey}`, ...(lead.emailKey ? [`email:${lead.emailKey}`] : [])]
}

/**
 * Filas repetidas DENTRO del archivo: la segunda aparición (y siguientes) se rechaza con el
 * número de la primera. Devuelve fila → motivo.
 */
export function fileDuplicates(entity: ImportEntity, built: Built[]): Map<number, string> {
  const firstRow = new Map<string, number>()
  const out = new Map<number, string>()
  for (const b of built) {
    if (!b.ok) continue
    const keys = keysOf(entity, b.data)
    const seen = keys.map((k) => firstRow.get(k)).find((r) => r !== undefined)
    if (seen !== undefined) {
      out.set(b.row, `Duplicado dentro del archivo: repite la fila ${seen}`)
      continue
    }
    for (const k of keys) firstRow.set(k, b.row)
  }
  return out
}

export interface PlanContext {
  tenantId: string
  hashKeys: readonly Buffer[]
  /** Índice de propiedades (se carga una vez por importación y se actualiza al crear). */
  propertyIndex?: Map<string, string>
}

const reject = (row: number, message: string, field: string | null = null): PlannedRow => ({
  kind: 'reject',
  row,
  errors: [{ row, field, message }],
})

/** Plan de un grupo de filas ya construidas (consultas por lote con `= ANY`). */
export async function planRows(
  tx: Tx,
  ctx: PlanContext,
  entity: ImportEntity,
  built: Built[],
  dupInFile: Map<number, string>,
): Promise<PlannedRow[]> {
  const valid = built.filter(
    (b): b is Extract<Built, { ok: true }> => b.ok && !dupInFile.has(b.row),
  )
  if (entity === 'properties') {
    ctx.propertyIndex ??= await loadPropertyIndex(tx)
  }
  const index = ctx.propertyIndex
  const ownerPhones = valid.flatMap((b) => {
    const d = b.data as PropertyRowData | OwnerRowData
    if (entity === 'owners') return [(d as OwnerRowData).key]
    return entity === 'properties' && (d as PropertyRowData).ownerPhone
      ? [(d as PropertyRowData).ownerPhone as string]
      : []
  })
  const owners = entity === 'leads' ? new Map() : await ownersByPhone(tx, ownerPhones)
  const leadData = entity === 'leads' ? valid.map((b) => b.data as LeadRowData) : []
  const leads = await leadsByContact(
    tx,
    leadData.map((d) => d.phoneKey),
    leadData.flatMap((d) => (d.emailKey ? [d.emailKey] : [])),
  )
  const excluded = await excludedPhones(
    tx,
    ctx.tenantId,
    ctx.hashKeys,
    leadData.map((d) => d.phoneKey),
  )
  const advisors = await advisorsByEmail(
    tx,
    leadData.flatMap((d) => (d.assignedToEmail ? [d.assignedToEmail] : [])),
  )

  return built.map((b): PlannedRow => {
    if (!b.ok) return { kind: 'reject', row: b.row, errors: b.errors }
    const dup = dupInFile.get(b.row)
    if (dup) return reject(b.row, dup)
    let existingId: string | null = null
    let refId: string | null = null
    if (entity === 'properties') {
      const d = b.data as PropertyRowData
      existingId = (d.key && index?.get(d.key)) || null
      if (d.ownerPhone) {
        refId = owners.get(d.ownerPhone) ?? null
        if (!refId) {
          return reject(
            b.row,
            'Celular del propietario: no hay un propietario registrado con ese número',
            'ownerPhone',
          )
        }
      }
    } else if (entity === 'owners') {
      existingId = owners.get((b.data as OwnerRowData).key) ?? null
    } else {
      const d = b.data as LeadRowData
      const source = excluded.get(d.phoneKey)
      if (source) return reject(b.row, EXCLUSION_REASON[source], 'phone')
      existingId =
        leads.byPhone.get(d.phoneKey) ?? (d.emailKey ? leads.byEmail.get(d.emailKey) : null) ?? null
      if (d.assignedToEmail) {
        refId = advisors.get(d.assignedToEmail) ?? null
        if (!refId) {
          return reject(
            b.row,
            'Asesor (correo): no es un asesor activo de la inmobiliaria',
            'assignedToEmail',
          )
        }
      }
    }
    return {
      kind: existingId ? 'existing' : 'create',
      row: b.row,
      data: b.data,
      provided: b.provided,
      existingId,
      refId,
    }
  })
}
