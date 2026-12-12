import type {
  DeletedContentVisibility,
  DeleteForEveryonePolicy,
  InboxMediaSettings,
  UserRole,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { tenants } from '../../db/schema'
import type { Scope } from '../../lib/scope'
import { readSettings } from '../settings/mappers'

/*
 * Reglas de la Bandeja editables en Configuración › Bandeja: quién elimina para
 * todos, quién oculta «para mí» y quién ve el CONTENIDO de lo eliminado u oculto. Una sola fuente
 * para la API (lo que no se puede, 403; lo que no se ve, no se envía) y la web (mismos ajustes en
 * `GET /v1/inbox/media-settings`).
 */

export async function inboxSettingsOf(tx: Tx, tenantId: string): Promise<InboxMediaSettings> {
  const [t] = await tx
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
  return readSettings(t?.settings).inbox
}

/** ¿Este rol ve el contenido de lo eliminado u oculto? (`team` = todos, también solo lectura). */
export function canSeeRemoved(role: UserRole, visibility: DeletedContentVisibility): boolean {
  if (visibility === 'team') return true
  if (visibility === 'writers') return role === 'admin' || role === 'agent'
  return role === 'admin'
}

/** Política «autor y admins / todo el equipo / solo admins» aplicada a un mensaje. */
export function policyAllows(
  policy: DeleteForEveryonePolicy,
  scope: Pick<Scope, 'auth'>,
  authorId: string | null,
): boolean {
  if (scope.auth.role === 'admin') return true
  if (policy === 'team') return true
  if (policy === 'author_and_admins') return !!authorId && authorId === scope.auth.userId
  return false
}
