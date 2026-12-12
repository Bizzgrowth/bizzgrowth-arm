import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import type { Tx } from '../../db/client'
import { contactAvatars } from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { type AvatarSize, avatarVersion, roleSeesAvatar } from './avatar-url'
import * as repo from './repo'
import { filtersOf } from './service'

/*
 * Servir la foto de perfil guardada: `GET /v1/inbox/:id/avatar?size=thumb|full&v=…`
 * (`conversations:read`). Mismas reglas que el resto de la bandeja: la conversación debe ser
 * visible para quien consulta (tenant, borrado lógico y «solo las asignadas»); si no, el mismo 404
 * que una inexistente. Quien ve los contactos enmascarados (FIELD_POLICY: solo lectura) tampoco
 * ve la foto: 404 aquí y `avatarUrl`/`picture` en null en las respuestas. `v` cambia con cada
 * foto nueva (huella de la clave), así que el navegador puede guardarla en su caché PRIVADA.
 */

/** Cuánto puede guardar el navegador la foto (URL versionada; caché privada, nunca compartida). */
const CACHE = 'private, max-age=86400'

export async function serveAvatar(
  deps: Pick<AppDeps, 'storage'>,
  c: Context<AppEnv>,
  scope: Scope,
  conversationId: string,
  size: AvatarSize,
) {
  if (!roleSeesAvatar(scope.auth.role)) throw errors.notFound('Foto')
  const key = await scope.db.read(async (tx) => {
    const row = await repo.inboxRow(tx, conversationId, filtersOf(scope))
    return row ? avatarKey(tx, row.c.leadId, size) : null
  })
  return sendAvatarFile(deps, c, scope, key)
}

/** Clave guardada de la foto de un lead (miniatura o grande), o null. */
export async function avatarKey(tx: Tx, leadId: string, size: AvatarSize): Promise<string | null> {
  const [a] = await tx
    .select({ thumb: contactAvatars.thumbKey, full: contactAvatars.fullKey })
    .from(contactAvatars)
    .where(eq(contactAvatars.leadId, leadId))
  return (size === 'full' ? a?.full : a?.thumb) ?? null
}

/**
 * Envía el archivo (también lo usa `GET /v1/leads/:id/avatar`). La clave debe ser de la
 * carpeta privada de fotos del MISMO tenant (defensa en profundidad); si no, el 404 genérico.
 */
export async function sendAvatarFile(
  deps: Pick<AppDeps, 'storage'>,
  c: Context<AppEnv>,
  scope: Scope,
  key: string | null,
) {
  if (!key?.startsWith(`${scope.auth.tenant.id}/contact-avatars/`)) throw errors.notFound('Foto')
  const info = await deps.storage.stat(key)
  if (!info) throw errors.notFound('Foto')
  const etag = `"${avatarVersion(key)}"`
  c.header('Cache-Control', CACHE)
  c.header('Vary', 'Cookie')
  c.header('ETag', etag)
  c.header('X-Content-Type-Options', 'nosniff')
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304)
  const file = await deps.storage.get(key)
  if (!file) throw errors.notFound('Foto')
  c.header('Content-Type', 'image/webp')
  c.header('Content-Length', String(info.size))
  const body = Readable.toWeb(file.stream) as WebReadableStream<Uint8Array>
  return c.body(body as unknown as ReadableStream<Uint8Array>, 200)
}
