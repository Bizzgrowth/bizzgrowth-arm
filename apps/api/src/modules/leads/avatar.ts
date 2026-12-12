import type { Context } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { avatarKey, sendAvatarFile } from '../inbox/avatar-file'
import { type AvatarSize, contactPhotoVisible } from '../inbox/avatar-url'
import * as repo from './repo'

/*
 * Foto de perfil del contacto en Leads: la MISMA foto guardada de la Bandeja ( * `contact_avatars`), servida por lead (`GET /v1/leads/:id/avatar?size=thumb|full&v=…`,
 * `leads:read`) para no tener que elegir una conversación. Misma paridad: quien ve los contactos
 * enmascarados (solo lectura) y las API keys no la reciben (`avatarUrl` null) y aquí reciben el
 * 404 genérico, igual que un lead ajeno o inexistente o un lead sin foto.
 */

export async function serveLeadAvatar(
  deps: Pick<AppDeps, 'storage'>,
  c: Context<AppEnv>,
  scope: Scope,
  leadId: string,
  size: AvatarSize,
) {
  if (!contactPhotoVisible(scope.auth)) throw errors.notFound('Foto')
  const key = await scope.db.read(async (tx) =>
    (await repo.findById(tx, leadId)) ? avatarKey(tx, leadId, size) : null,
  )
  return sendAvatarFile(deps, c, scope, key)
}
