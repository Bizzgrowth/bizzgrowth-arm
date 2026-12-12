import type {
  Deleted,
  PropertyVisitSchedule,
  VisitSchedule,
  VisitScheduleInput,
} from '@inmobiliaria/contracts'
import { and, asc, eq, inArray, isNotNull, notInArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { PG, pgErrorOf } from '../../db/ops/pg-error'
import { properties, visitSchedules } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'

/*
 * Horarios de visita por inmueble o proyecto (ASISTENTE-CONFIGURABLE.md §7.4): un horario
 * con nombre (sala de ventas, apartamento modelo, edificio) que comparten varias propiedades. Se
 * edita una vez y vale para todas las que lo usan; la agenda lo lee en cada consulta, así que el
 * cambio llega al asistente en su siguiente pregunta. Lee el equipo; escribe quien edita
 * propiedades (RLS `writers` de 0331).
 */

const NOT_FOUND = 'Horario de visitas'

type Row = typeof visitSchedules.$inferSelect

async function propertiesOf(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map<string, VisitSchedule['properties']>()
  const rows = await tx
    .select({
      id: properties.id,
      title: properties.title,
      propertyCode: properties.propertyCode,
      scheduleId: properties.visitScheduleId,
    })
    .from(properties)
    .where(inArray(properties.visitScheduleId, ids))
    .orderBy(asc(properties.title))
  const out = new Map<string, VisitSchedule['properties']>()
  for (const r of rows) {
    if (!r.scheduleId) continue
    const list = out.get(r.scheduleId) ?? []
    list.push({ id: r.id, title: r.title, propertyCode: r.propertyCode })
    out.set(r.scheduleId, list)
  }
  return out
}

function toSchedule(r: Row, props: VisitSchedule['properties']): VisitSchedule {
  return {
    id: r.id,
    name: r.name,
    slots: [...r.slots].sort(
      (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
    ),
    isActive: r.isActive,
    properties: props,
    updatedAt: r.updatedAt.toISOString(),
  }
}

async function loadOne(tx: Tx, id: string): Promise<VisitSchedule> {
  const [row] = await tx.select().from(visitSchedules).where(eq(visitSchedules.id, id))
  if (!row) throw errors.notFound(NOT_FOUND)
  return toSchedule(row, (await propertiesOf(tx, [id])).get(id) ?? [])
}

export function listVisitSchedules(scope: Scope): Promise<{ items: VisitSchedule[] }> {
  return scope.db.read(async (tx) => {
    const rows = await tx.select().from(visitSchedules).orderBy(asc(visitSchedules.name))
    const props = await propertiesOf(
      tx,
      rows.map((r) => r.id),
    )
    return { items: rows.map((r) => toSchedule(r, props.get(r.id) ?? [])) }
  })
}

/** Las propiedades pedidas existen en el tenant (RLS); si no, 400 sin decir de quién son. */
async function assertProperties(tx: Tx, ids: string[]) {
  if (ids.length === 0) return
  const found = await tx
    .select({ id: properties.id })
    .from(properties)
    .where(inArray(properties.id, ids))
  if (found.length !== new Set(ids).size) {
    const message = 'Alguna propiedad no existe'
    throw errors.validation(message, [{ path: ['propertyIds'], message }])
  }
}

/** Deja EXACTAMENTE `ids` con este horario (las demás que lo usaban quedan sin horario propio). */
async function replaceProperties(tx: Tx, scheduleId: string, ids: string[]) {
  await assertProperties(tx, ids)
  const unique = [...new Set(ids)]
  await tx
    .update(properties)
    .set({ visitScheduleId: null })
    .where(
      and(
        eq(properties.visitScheduleId, scheduleId),
        unique.length ? notInArray(properties.id, unique) : isNotNull(properties.id),
      ),
    )
  if (unique.length) {
    await tx
      .update(properties)
      .set({ visitScheduleId: scheduleId })
      .where(inArray(properties.id, unique))
  }
}

function duplicateName(err: unknown): boolean {
  const pg = pgErrorOf(err)
  return pg?.code === PG.uniqueViolation && pg.constraint_name === 'visit_schedules_tenant_name_key'
}

const nameTaken = () => {
  const message = 'Ya existe un horario con ese nombre'
  return errors.validation(message, [{ path: ['name'], message }])
}

export function createVisitSchedule(
  scope: Scope,
  input: VisitScheduleInput,
): Promise<VisitSchedule> {
  return scope.db.run(async (tx) => {
    let row: Row | undefined
    try {
      ;[row] = await tx.transaction((sp) =>
        sp
          .insert(visitSchedules)
          .values({
            tenantId: scope.auth.tenant.id,
            name: input.name,
            slots: input.slots,
            isActive: input.isActive,
            createdBy: scope.auth.userId,
          })
          .returning(),
      )
    } catch (err) {
      if (duplicateName(err)) throw nameTaken()
      throw err
    }
    if (!row) throw errors.notFound(NOT_FOUND)
    if (input.propertyIds) await replaceProperties(tx, row.id, input.propertyIds)
    await audit(tx, scope, {
      action: 'visit_schedule.created',
      entity: 'visit_schedule',
      entityId: row.id,
      diff: {
        name: input.name,
        slots: input.slots.length,
        isActive: input.isActive,
        properties: input.propertyIds?.length,
      },
    })
    return loadOne(tx, row.id)
  })
}

export function updateVisitSchedule(
  scope: Scope,
  id: string,
  input: VisitScheduleInput,
): Promise<VisitSchedule> {
  return scope.db.run(async (tx) => {
    let rows: Row[]
    try {
      rows = await tx.transaction((sp) =>
        sp
          .update(visitSchedules)
          .set({ name: input.name, slots: input.slots, isActive: input.isActive })
          .where(eq(visitSchedules.id, id))
          .returning(),
      )
    } catch (err) {
      if (duplicateName(err)) throw nameTaken()
      throw err
    }
    if (rows.length === 0) throw errors.notFound(NOT_FOUND)
    if (input.propertyIds) await replaceProperties(tx, id, input.propertyIds)
    await audit(tx, scope, {
      action: 'visit_schedule.updated',
      entity: 'visit_schedule',
      entityId: id,
      diff: {
        name: input.name,
        slots: input.slots.length,
        isActive: input.isActive,
        properties: input.propertyIds?.length,
      },
    })
    return loadOne(tx, id)
  })
}

export function deleteVisitSchedule(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const [row] = await tx
      .delete(visitSchedules)
      .where(eq(visitSchedules.id, id))
      .returning({ id: visitSchedules.id, name: visitSchedules.name })
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'visit_schedule.deleted',
      entity: 'visit_schedule',
      entityId: id,
      diff: { name: row.name },
    })
    return { id, deleted: true }
  })
}

/** Ficha de la propiedad: elegir su horario (o quitarlo: «igual al horario del equipo»). */
export function setPropertyVisitSchedule(
  scope: Scope,
  propertyId: string,
  visitScheduleId: string | null,
): Promise<PropertyVisitSchedule> {
  return scope.db.run(async (tx) => {
    if (visitScheduleId) {
      const [s] = await tx
        .select({ id: visitSchedules.id })
        .from(visitSchedules)
        .where(eq(visitSchedules.id, visitScheduleId))
      if (!s) {
        const message = 'Horario de visitas no encontrado'
        throw errors.validation(message, [{ path: ['visitScheduleId'], message }])
      }
    }
    const [row] = await tx
      .update(properties)
      .set({ visitScheduleId })
      .where(eq(properties.id, propertyId))
      .returning({ id: properties.id })
    if (!row) throw errors.notFound('Propiedad')
    await audit(tx, scope, {
      action: 'property.visit_schedule_changed',
      entity: 'property',
      entityId: propertyId,
      diff: { visitScheduleId },
    })
    return { propertyId, visitScheduleId }
  })
}
