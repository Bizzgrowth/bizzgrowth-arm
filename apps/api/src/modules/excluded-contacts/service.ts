import {
  type Deleted,
  type ExcludedContact,
  type ExcludedContactCreateInput,
  type ExcludedContactListQuery,
  type ExcludedContactSource,
  normalizePhone,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { contactHashes } from '../data-rights/contact-hash'
import * as repo from './repo'

/*
 * Contactos excluidos (`/v1/excluded-contacts`): el bot no responde a estos números.
 * Teléfono normalizado a E.164 por el contrato; repetido → 409 (índice único por tenant).
 * v1 no validaba el teléfono ni guardaba quién lo excluyó (`created_by`).
 */

const toContact = (r: repo.ExcludedRow): ExcludedContact => ({
  id: r.id,
  phone: r.phone,
  source: (r.source as ExcludedContactSource) ?? 'manual',
  name: r.name,
  reason: r.reason,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
})

export async function listExcluded(
  scope: Scope,
  q: ExcludedContactListQuery,
  hashKeys: readonly Buffer[] = [],
): Promise<Paginated<ExcludedContact>> {
  const phone = q.search ? normalizePhone(q.search) : null
  const hashes = phone
    ? contactHashes(hashKeys, scope.auth.tenant.id, { channel: 'whatsapp', id: phone })
    : []
  const { rows, total } = await scope.db.read((tx) => repo.list(tx, q, hashes))
  return paginated(rows.map(toContact), total, q)
}

export async function createExcluded(
  scope: Scope,
  input: ExcludedContactCreateInput,
): Promise<ExcludedContact> {
  return scope.db.run(async (tx) => {
    const row = await repo.insert(tx, {
      tenantId: scope.auth.tenant.id,
      phone: input.phone,
      name: input.name ?? null,
      reason: input.reason ?? null,
      createdBy: scope.auth.userId,
    })
    await audit(tx, scope, {
      action: 'excluded_contact.created',
      entity: 'excluded_contact',
      entityId: row.id,
      diff: { phone: row.phone, reason: row.reason },
    })
    return toContact(row)
  })
}

export async function deleteExcluded(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const row = await repo.remove(tx, id)
    if (!row) throw errors.notFound('Contacto excluido')
    await audit(tx, scope, {
      action: 'excluded_contact.deleted',
      entity: 'excluded_contact',
      entityId: id,
      diff: { phone: row.phone },
    })
    return { id, deleted: true as const }
  })
}
