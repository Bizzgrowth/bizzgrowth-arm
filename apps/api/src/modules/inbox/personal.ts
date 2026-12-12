import {
  type ArchiveInput,
  INBOX_MAX_PINNED,
  type InboxItem,
  type PinInput,
} from '@inmobiliaria/contracts'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import * as repo from './repo'
import { itemIn } from './service'

/*
 * Estado PERSONAL de cada chat (como WhatsApp en el celular de cada uno): fijar (máx. 3),
 * archivar (vuelve solo a la lista cuando el cliente escribe) y marcar como no leído. Vive en
 * `conversation_reads` (RLS: cada usuario solo sus filas); no se audita (no cambia datos del
 * cliente ni lo que ven los demás). Cualquier rol que ve la bandeja puede hacerlo.
 */

const key = (scope: Scope, conversationId: string) => ({
  userId: scope.auth.userId,
  conversationId,
  tenantId: scope.auth.tenant.id,
})

export function setPinned(
  scope: Scope,
  id: string,
  input: PinInput,
  now: Date,
): Promise<InboxItem> {
  return scope.db.run(async (tx) => {
    const item = await itemIn(tx, scope, id, now)
    if (input.pinned && !item.pinned) {
      if ((await repo.pinnedCount(tx, scope.auth.userId)) >= INBOX_MAX_PINNED) {
        throw errors.conflict(`Puedes fijar hasta ${INBOX_MAX_PINNED} chats`)
      }
    }
    // Fijar un archivado lo saca del archivo (como WhatsApp).
    await repo.upsertPersonal(
      tx,
      key(scope, id),
      input.pinned ? { pinnedAt: now, archivedAt: null } : { pinnedAt: null },
    )
    return itemIn(tx, scope, id, now)
  })
}

export function setArchived(
  scope: Scope,
  id: string,
  input: ArchiveInput,
  now: Date,
): Promise<InboxItem> {
  return scope.db.run(async (tx) => {
    await itemIn(tx, scope, id, now)
    // Archivar desfija.
    await repo.upsertPersonal(
      tx,
      key(scope, id),
      input.archived ? { archivedAt: now, pinnedAt: null } : { archivedAt: null },
    )
    return itemIn(tx, scope, id, now)
  })
}

export function markUnread(scope: Scope, id: string, now: Date): Promise<InboxItem> {
  return scope.db.run(async (tx) => {
    await itemIn(tx, scope, id, now)
    await repo.upsertPersonal(tx, key(scope, id), { markedUnread: true })
    return itemIn(tx, scope, id, now)
  })
}
