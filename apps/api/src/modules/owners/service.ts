import {
  type AvailabilityReplaceInput,
  type AvailabilitySlotRow,
  type ContactPhone,
  type Deleted,
  type OwnerAvailabilitySummary,
  type OwnerCreateInput,
  type OwnerDetail,
  type OwnerListItem,
  type OwnerListQuery,
  type OwnerUpdateInput,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { audit, shallowDiff } from '../../lib/audit'
import { requestExternalSync, requestExternalSyncWhere } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { toAvailableSlot, toDetail, toListItem, toOwner, toSlot } from './mappers'
import * as repo from './repo'

/*
 * Propietarios (`/v1/owners`). Lectura: cualquier rol. Escritura: `owners:write`
 * (admin/agent; RLS igual). Disponibilidad: reemplazo atómico en UNA transacción
 * (v1 borraba e insertaba desde el navegador y podía dejar al propietario sin franjas).
 */

const NOT_FOUND = 'Propietario'

/** O-2: teléfonos adicionales sin repetir (ya normalizados a E.164 por el contrato). */
function assertContactPhones(main: string | undefined, list: ContactPhone[] | undefined) {
  if (!list) return
  const seen = new Set<string>(main ? [main] : [])
  list.forEach((c, i) => {
    if (seen.has(c.phone)) {
      throw errors.validation('Teléfono repetido', [
        { path: ['contactPhones', i, 'phone'], message: 'Este teléfono ya está registrado' },
      ])
    }
    seen.add(c.phone)
  })
}

async function loadDetail(tx: Tx, id: string): Promise<OwnerDetail> {
  const row = await repo.findById(tx, id)
  if (!row) throw errors.notFound(NOT_FOUND)
  const [slots, props] = await Promise.all([repo.slots(tx, id), repo.ownerProperties(tx, id)])
  return toDetail(row, slots, props)
}

export async function listOwners(
  scope: Scope,
  q: OwnerListQuery,
): Promise<Paginated<OwnerListItem>> {
  const { rows, total } = await scope.db.read((tx) => repo.list(tx, q))
  return paginated(rows.map(toListItem), total, q)
}

export async function getOwner(scope: Scope, id: string): Promise<OwnerDetail> {
  return scope.db.read((tx) => loadDetail(tx, id))
}

export async function createOwner(scope: Scope, input: OwnerCreateInput): Promise<OwnerDetail> {
  assertContactPhones(input.phone, input.contactPhones)
  return scope.db.run(async (tx) => {
    const row = await repo.insert(tx, {
      tenantId: scope.auth.tenant.id,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      contactPhones: input.contactPhones,
      contactPreference: [...new Set(input.contactPreference)],
      availabilityNotes: input.availabilityNotes ?? null,
      requiresVisitApproval: input.requiresVisitApproval,
    })
    await audit(tx, scope, {
      action: 'owner.created',
      entity: 'owner',
      entityId: row.id,
      diff: { name: row.name, phone: row.phone },
    })
    return loadDetail(tx, row.id)
  })
}

export async function updateOwner(
  scope: Scope,
  id: string,
  input: OwnerUpdateInput,
): Promise<OwnerDetail> {
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id)
    if (!before) throw errors.notFound(NOT_FOUND)
    assertContactPhones(input.phone ?? before.phone, input.contactPhones)
    const values: Partial<repo.OwnerInsert> = {}
    if (input.name !== undefined) values.name = input.name
    if (input.phone !== undefined) values.phone = input.phone
    if (input.email !== undefined) values.email = input.email
    if (input.contactPhones !== undefined) values.contactPhones = input.contactPhones
    if (input.contactPreference !== undefined) {
      values.contactPreference = [...new Set(input.contactPreference)]
    }
    if (input.availabilityNotes !== undefined) values.availabilityNotes = input.availabilityNotes
    if (input.requiresVisitApproval !== undefined) {
      values.requiresVisitApproval = input.requiresVisitApproval
    }
    const after = await repo.update(tx, id, values)
    if (!after) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'owner.updated',
      entity: 'owner',
      entityId: id,
      diff: shallowDiff(toOwner(before), toOwner(after), Object.keys(input)),
    })
    // la página del propietario en Notion (si la tiene) se actualiza.
    await requestExternalSync(tx, scope.auth.tenant.id, 'owner', id)
    return loadDetail(tx, id)
  })
}

/** Borra al propietario; sus propiedades quedan sin propietario (FK `ON DELETE SET NULL`). */
export async function deleteOwner(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id, true)
    if (!before) throw errors.notFound(NOT_FOUND)
    const detached = await repo.countProperties(tx, id)
    // Notion archiva la página del propietario y quita la relación de sus propiedades.
    await requestExternalSyncWhere(tx, scope.auth.tenant.id, { ownerId: id })
    await requestExternalSync(tx, scope.auth.tenant.id, 'owner', id)
    const row = await repo.remove(tx, id)
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'owner.deleted',
      entity: 'owner',
      entityId: id,
      diff: { name: row.name, phone: row.phone, propertiesDetached: detached },
    })
    return { id, deleted: true as const }
  })
}

export async function getAvailability(
  scope: Scope,
  id: string,
): Promise<{ slots: AvailabilitySlotRow[]; requiresVisitApproval: boolean }> {
  return scope.db.read(async (tx) => {
    const owner = await repo.findById(tx, id)
    if (!owner) throw errors.notFound(NOT_FOUND)
    const slots = await repo.slots(tx, id)
    return { slots: slots.map(toSlot), requiresVisitApproval: owner.requiresVisitApproval }
  })
}

/**
 * Reemplazo ATÓMICO: bloquea la fila del propietario (serializa dos PUT simultáneos), borra
 * e inserta las franjas y ajusta `requires_visit_approval` en la misma transacción. Si algo
 * falla, queda todo como estaba. Sin `requiresVisitApproval` → `slots.length > 0` (regla v1).
 */
export async function replaceAvailability(
  scope: Scope,
  id: string,
  input: AvailabilityReplaceInput,
): Promise<{ slots: AvailabilitySlotRow[]; requiresVisitApproval: boolean }> {
  return scope.db.run(async (tx) => {
    const owner = await repo.findById(tx, id, true)
    if (!owner) throw errors.notFound(NOT_FOUND)
    const before = await repo.slots(tx, id)
    const slots = await repo.replaceSlots(tx, scope.auth.tenant.id, id, input.slots)
    const requiresVisitApproval = input.requiresVisitApproval ?? input.slots.length > 0
    if (requiresVisitApproval !== owner.requiresVisitApproval) {
      await repo.update(tx, id, { requiresVisitApproval })
    }
    await audit(tx, scope, {
      action: 'owner.availability_replaced',
      entity: 'owner',
      entityId: id,
      diff: {
        slots: { from: before.length, to: slots.length },
        ...(requiresVisitApproval !== owner.requiresVisitApproval
          ? {
              requiresVisitApproval: {
                from: owner.requiresVisitApproval,
                to: requiresVisitApproval,
              },
            }
          : {}),
      },
    })
    return { slots: slots.map(toSlot), requiresVisitApproval }
  })
}

/** Para agendar una visita a una propiedad: ¿requiere aprobación? ¿en qué franjas? */
export async function propertyOwnerAvailability(
  scope: Scope,
  propertyId: string,
): Promise<OwnerAvailabilitySummary> {
  return scope.db.read(async (tx) => {
    const owner = await repo.ownerOfProperty(tx, propertyId)
    if (owner === undefined) throw errors.notFound('Propiedad')
    if (!owner) return { requiresApproval: false, ownerName: null, slots: [] }
    const slots = await repo.slots(tx, owner.id, true)
    return {
      requiresApproval: owner.requiresVisitApproval,
      ownerName: owner.name,
      slots: slots.map(toAvailableSlot),
    }
  })
}
