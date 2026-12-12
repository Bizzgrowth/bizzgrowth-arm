import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { contactAvatars, leads } from '../../db/schema'
import { isSafeKey } from '../../integrations/storage'
import { emitDomainEvent } from '../../lib/domain-events'
import { publishEvent } from '../../realtime/hub'

/*
 * Los archivos de la foto de perfil no quedan huérfanos (CANALES-Y-BANDEJA.md §17.1).
 * La fila `contact_avatars` se va en cascada con el lead, pero los archivos de
 * `<tenant>/contact-avatars/<lead>/` no. Nunca se borran dentro de la transacción del borrado
 * (si se deshace, la foto seguiría en uso): la transacción emite `contact_avatar.purge` por el
 * outbox (con reintentos) y el manejador borra después de confirmar.
 *  - Borrar un lead (panel, supresión por derechos de datos, «Nuevo chat» revertido):
 *    {@link queueAvatarPurge} ANTES de borrar (después la fila ya no existe).
 *  - Unir leads (`merge-core.ts`): {@link mergeContactAvatars}. Si el que queda no tiene foto,
 *    hereda la del absorbido (la fila cambia de lead; los archivos se quedan en la carpeta del
 *    absorbido, que nadie borra mientras una fila los use). Si ya tenía, la del absorbido se borra.
 *  - Lo que no pasa por la app (SQL directo, borrar la inmobiliaria): el barrido diario
 *    (`avatar-sweep.ts`).
 * Regla única para borrar una carpeta: el lead ya no existe Y ninguna fila usa sus archivos.
 */

/** Carpeta del almacenamiento con las fotos de perfil (fuera de `/media`: solo la sirve la API). */
export const AVATAR_FOLDER = 'contact-avatars'

type AvatarKeys = Pick<typeof contactAvatars.$inferSelect, 'thumbKey' | 'fullKey' | 'sourceKey'>
export const keysOf = (r: AvatarKeys) =>
  [r.thumbKey, r.fullKey, r.sourceKey].filter((k): k is string => !!k)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: string) => UUID_RE.test(v)

/** Carpeta privada de las fotos de un contacto (sin `/` final, como pide `deletePrefix`). */
export const avatarFolder = (tenantId: string, leadId: string) =>
  `${tenantId}/${AVATAR_FOLDER}/${leadId}`

/** Archivos guardados de estos leads (se leen antes de que la cascada borre las filas). */
async function storedKeys(tx: Tx, leadIds: string[]): Promise<string[]> {
  if (leadIds.length === 0) return []
  const rows = await tx
    .select({
      thumbKey: contactAvatars.thumbKey,
      fullKey: contactAvatars.fullKey,
      sourceKey: contactAvatars.sourceKey,
    })
    .from(contactAvatars)
    .where(inArray(contactAvatars.leadId, leadIds))
  return rows.flatMap(keysOf)
}

/**
 * Pide borrar (tras confirmar la transacción) la foto de los leads que se van a borrar. Llamar
 * DENTRO de la transacción y ANTES del `delete` del lead.
 */
export async function queueAvatarPurge(tx: Tx, tenantId: string, leadIds: string[]) {
  if (leadIds.length === 0) return
  await emitDomainEvent(tx, tenantId, 'contact_avatar.purge', {
    leadIds,
    keys: await storedKeys(tx, leadIds),
  })
}

/**
 * Unión de leads: la foto del absorbido (`sourceId`) no queda huérfana. Se conserva para el que
 * queda (`targetId`) si este no tiene foto lista; si no, se borra. Corre en la transacción de la
 * unión, antes de borrar el absorbido.
 */
export async function mergeContactAvatars(
  tx: Tx,
  tenantId: string,
  targetId: string,
  sourceId: string,
): Promise<'inherited' | 'discarded' | 'none'> {
  const rows = await tx
    .select()
    .from(contactAvatars)
    .where(inArray(contactAvatars.leadId, [targetId, sourceId]))
    .for('update')
  const target = rows.find((r) => r.leadId === targetId)
  const source = rows.find((r) => r.leadId === sourceId)
  const keys: string[] = []
  let outcome: 'inherited' | 'discarded' | 'none' = 'none'
  if (source?.thumbKey && !target?.thumbKey) {
    // El que queda hereda la foto (su fila sin foto lista, y lo que tuviera a medio convertir, sobran).
    if (target) {
      keys.push(...keysOf(target))
      await tx.delete(contactAvatars).where(eq(contactAvatars.id, target.id))
    }
    if (source.sourceKey) keys.push(source.sourceKey)
    await tx
      .update(contactAvatars)
      .set({
        leadId: targetId,
        status: 'ready',
        sourceKey: null,
        // La huella de una foto a medio convertir no es la de la lista: se vuelve a comparar.
        sourceHash: source.status === 'ready' ? source.sourceHash : null,
        requestedAt: null,
      })
      .where(eq(contactAvatars.id, source.id))
    await publishEvent(tx, tenantId, 'conversation.avatar', { leadId: targetId })
    outcome = 'inherited'
  } else if (source) {
    keys.push(...keysOf(source))
    outcome = 'discarded'
  }
  await emitDomainEvent(tx, tenantId, 'contact_avatar.purge', { leadIds: [sourceId], keys })
  return outcome
}

const textArray = (values: string[]): SQL =>
  values.length
    ? sql`array[${sql.join(
        values.map((v) => sql`${v}`),
        sql`, `,
      )}]::text[]`
    : sql`array[]::text[]`

/**
 * Archivos de estas carpetas (o estas claves) que alguna fila del tenant sigue usando (p. ej. una
 * foto heredada en una unión vive en la carpeta del lead absorbido).
 */
export async function referencedAvatarKeys(
  tx: Tx,
  tenantId: string,
  leadIds: string[],
  keys: string[] = [],
): Promise<string[]> {
  if (leadIds.length === 0 && keys.length === 0) return []
  const rows = await tx.execute<{ k: string }>(sql`
    select k from public.contact_avatars a
      cross join lateral unnest(array[a.thumb_key, a.full_key, a.source_key]) as k
     where a.tenant_id = ${tenantId}::uuid and k is not null
       and (split_part(k, '/', 3) = any(${textArray(leadIds)}) or k = any(${textArray(keys)}))`)
  return rows.map((r) => r.k)
}

/** Leads (de estos ids) que siguen existiendo en el tenant. */
export async function existingLeads(tx: Tx, tenantId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, ids)))
  return new Set(rows.map((r) => r.id))
}

/** Carpeta (= id del lead) de una clave `<tenant>/contact-avatars/<lead>/<archivo>`. */
export const folderOfKey = (key: string) => key.split('/')[2] ?? ''

export type PurgeDeps = Pick<AppDeps, 'data' | 'storage' | 'logger'>

/**
 * Manejador de `contact_avatar.purge` (outbox, idempotente). Solo toca la carpeta de fotos del
 * MISMO tenant; una carpeta se borra si su lead ya no existe y ninguna fila usa sus archivos.
 */
export async function purgeContactAvatarFiles(
  deps: PurgeDeps,
  tenantId: string,
  payload: { leadIds: string[]; keys: string[] },
): Promise<{ folders: number; files: number }> {
  if (!isUuid(tenantId)) return { folders: 0, files: 0 }
  const root = `${tenantId}/${AVATAR_FOLDER}/`
  const folders = [...new Set(payload.leadIds.filter(isUuid))]
  const keys = [...new Set(payload.keys)].filter(
    (k) => k.startsWith(root) && isSafeKey(k) && isUuid(folderOfKey(k)),
  )
  const { alive, used } = await deps.data.withSystem(async (tx) => ({
    alive: await existingLeads(tx, tenantId, folders),
    used: new Set(await referencedAvatarKeys(tx, tenantId, folders, keys)),
  }))
  const usedFolders = new Set([...used].map(folderOfKey))
  let files = 0
  for (const key of keys) {
    if (used.has(key)) continue
    await deps.storage.delete(key)
    files++
  }
  let removed = 0
  for (const id of folders) {
    if (alive.has(id) || usedFolders.has(id)) continue
    await deps.storage.deletePrefix(avatarFolder(tenantId, id))
    removed++
  }
  return { folders: removed, files }
}
