import {
  canChangePropertyStatus,
  type PropertyCreateInput,
  type PropertyStatus,
} from '@inmobiliaria/contracts'
import { eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { properties } from '../../db/schema'
import { emitDomainEvent } from '../../lib/domain-events'
import { reviewPropertyText } from '../moderation/service'
import type { PropertyTextInput } from '../moderation/text'
import type { PlannedRow } from './plan'
import type { PropertyRowData } from './rows-entities'
import {
  type BatchOutcome,
  emptyOutcome,
  inSavepoint,
  insertWithFallback,
  pickProvided,
  type WriteContext,
  writeErrorReason,
} from './write-common'

/*
 * Propiedades importadas. Mismas reglas que el alta manual (`properties/service.ts`):
 * revisión del texto (obsceno → fila rechazada; dudoso o cifra absurda → se publica con alerta,
 * ) y el código `PROP-n` lo asigna la base. NO saltan la moderación. La sincronización externa y la revisión con IA se encolan por lote (ver
 * `followups.ts`), nunca una por fila en la transacción.
 */

type Insert = typeof properties.$inferInsert
type Row = typeof properties.$inferSelect
type Planned = Extract<PlannedRow, { kind: 'create' | 'existing' }>

const num = (v: number | null | undefined) => (v === null || v === undefined ? v : String(v))

/** Contrato → columnas (NUMERIC como texto). Solo lo definido. */
function columns(input: Partial<PropertyCreateInput>): Partial<Insert> {
  const out: Partial<Insert> = {}
  const set = <K extends keyof Insert>(k: K, v: Insert[K] | undefined) => {
    if (v !== undefined) out[k] = v
  }
  set('title', input.title)
  set('description', input.description)
  set('propertyCode', input.propertyCode)
  set('propertyType', input.propertyType)
  set('operationType', input.operationType)
  set('isForSale', input.isForSale)
  set('isForRent', input.isForRent)
  set('price', input.price === undefined ? undefined : String(input.price))
  set('rentPrice', num(input.rentPrice))
  set('adminFee', num(input.adminFee))
  set('currency', input.currency)
  set('stratum', input.stratum)
  set('address', input.address)
  set('city', input.city)
  set('state', input.state)
  set('country', input.country)
  set('zone', input.zone)
  set('latitude', num(input.latitude))
  set('longitude', num(input.longitude))
  set('locationPrecision', input.locationPrecision)
  set('bedrooms', input.bedrooms)
  set('bathrooms', num(input.bathrooms))
  set('parkingSpots', input.parkingSpots)
  set('storageRooms', input.storageRooms)
  set('totalArea', num(input.totalArea))
  set('builtArea', num(input.builtArea))
  set('yearBuilt', input.yearBuilt)
  set('amenities', input.amenities)
  set('status', input.status)
  set('isFeatured', input.isFeatured)
  return out
}

/** Texto y cifras que revisa la moderación, desde una fila guardada. */
function textOf(r: Row): PropertyTextInput & { moderationFlags: Row['moderationFlags'] } {
  const n = (v: string | null) => (v === null ? null : Number(v))
  return {
    title: r.title,
    description: r.description,
    amenities: r.amenities,
    propertyType: r.propertyType,
    operationType: r.operationType,
    isForSale: r.isForSale,
    isForRent: r.isForRent,
    price: Number(r.price),
    rentPrice: n(r.rentPrice),
    currency: r.currency,
    totalArea: n(r.totalArea),
    builtArea: n(r.builtArea),
    bedrooms: r.bedrooms,
    bathrooms: n(r.bathrooms),
    yearBuilt: r.yearBuilt,
    moderationFlags: r.moderationFlags,
  }
}

export async function writeProperties(
  tx: Tx,
  ctx: WriteContext,
  planned: PlannedRow[],
  index: Map<string, string>,
): Promise<BatchOutcome> {
  const out = emptyOutcome()
  const toCreate: { row: number; values: Insert; key: string | null }[] = []
  const toUpdate: Planned[] = []
  for (const p of planned) {
    if (p.kind === 'reject') {
      out.rejected.push(...p.errors)
      continue
    }
    if (p.kind === 'existing') {
      if (ctx.duplicateMode === 'skip') out.skipped++
      else toUpdate.push(p)
      continue
    }
    const d = p.data as PropertyRowData
    try {
      const review = reviewPropertyText(d.input, null)
      toCreate.push({
        row: p.row,
        key: d.key,
        values: {
          ...columns(d.input),
          title: d.input.title,
          propertyType: d.input.propertyType,
          operationType: d.input.operationType,
          price: String(d.input.price),
          city: d.input.city,
          state: d.input.state,
          tenantId: ctx.tenantId,
          createdBy: ctx.userId,
          ownerId: p.refId,
          moderationFlags: review.flags,
          alertStatus: review.alertStatus ?? null,
        },
      })
    } catch (err) {
      out.rejected.push({ row: p.row, field: null, message: writeErrorReason(err) })
    }
  }
  const created = await insertWithFallback(tx, toCreate, (sp, values) =>
    sp.insert(properties).values(values).returning({ id: properties.id }),
  )
  out.rejected.push(...created.rejected)
  for (const item of toCreate) {
    const id = created.ids.get(item.row)
    if (!id) continue
    out.created.push(id)
    // Las filas siguientes del archivo ven esta como existente.
    if (item.key) index.set(item.key, id)
  }
  if (toUpdate.length > 0) await updateExisting(tx, ctx, toUpdate, out)
  return out
}

/** Modo "actualizar": solo los campos que trae la fila, con la misma moderación de editar. */
async function updateExisting(tx: Tx, ctx: WriteContext, rows: Planned[], out: BatchOutcome) {
  const ids = rows.map((r) => r.existingId as string)
  const before = new Map(
    (await tx.select().from(properties).where(inArray(properties.id, ids))).map((r) => [r.id, r]),
  )
  for (const p of rows) {
    const prev = before.get(p.existingId as string)
    if (!prev) {
      out.rejected.push({ row: p.row, field: null, message: 'La propiedad ya no existe' })
      continue
    }
    const d = p.data as PropertyRowData
    const changes = pickProvided(d.input, p.provided)
    // a «Reservada» solo se llega desde «Activa» (misma regla que al editar).
    if (changes.status && !canChangePropertyStatus(prev.status as PropertyStatus, changes.status)) {
      out.rejected.push({
        row: p.row,
        field: 'status',
        message: 'Solo una propiedad activa se puede marcar como reservada',
      })
      continue
    }
    const after = await inSavepoint(
      tx,
      p.row,
      async (sp) => {
        const base = textOf(prev)
        const review = reviewPropertyText({ ...base, ...changes }, base)
        const [row] = await sp
          .update(properties)
          .set({
            ...columns(changes),
            ...(p.refId ? { ownerId: p.refId } : {}),
            moderationFlags: review.flags,
            ...(review.alertStatus === undefined ? {} : { alertStatus: review.alertStatus }),
          })
          .where(eq(properties.id, prev.id))
          .returning({ id: properties.id, status: properties.status })
        if (!row) throw new Error('sin fila')
        // Al SALIR de `active`, aviso a los asesores con citas futuras (como al editar).
        if (prev.status === 'active' && row.status !== 'active') {
          await emitDomainEvent(sp, ctx.tenantId, 'property.deactivated', {
            propertyId: row.id,
            reason: 'manual',
            status: row.status as PropertyStatus,
            at: new Date().toISOString(),
          })
        }
        return row
      },
      out.rejected,
    )
    if (after) out.updated.push(after.id)
  }
}
