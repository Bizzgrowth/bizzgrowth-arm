import {
  AVATAR_FOLDER,
  avatarFolder,
  existingLeads,
  folderOfKey,
  isUuid,
  type PurgeDeps,
  referencedAvatarKeys,
} from './avatar-cleanup'

/*
 * Barrido diario de seguridad de las fotos de perfil (trabajo `contact-avatar-sweep`,
 * 03:55 UTC). Cubre lo que no pasa por la app: un lead borrado con SQL directo (como el del
 * en producción), una inmobiliaria borrada en cascada o un evento del outbox que murió.
 * Recorre `<tenant>/contact-avatars/<lead>/` y borra la carpeta si el lead ya no existe y ninguna
 * fila `contact_avatars` usa sus archivos (la misma regla que `contact_avatar.purge`).
 *  - Solo carpetas cuyo tenant y lead son UUID: la ruta la arma el código
 *    (`<uuid>/contact-avatars/<uuid>`), nunca sale de `contact-avatars/`.
 *  - Por lotes (una consulta por lote de carpetas) y con topes por corrida: lo que quede, mañana.
 *  - Deja registro de cuántas carpetas revisó y borró.
 */

export interface SweepLimits {
  /** Inmobiliarias (carpetas raíz) revisadas por corrida. */
  maxTenants: number
  /** Carpetas de contactos revisadas por inmobiliaria. */
  maxFoldersPerTenant: number
  /** Carpetas borradas por corrida (si se llega, se sigue al día siguiente). */
  maxDeletes: number
  /** Carpetas por consulta a la base. */
  batch: number
}

export const SWEEP_LIMITS: SweepLimits = {
  maxTenants: 5000,
  maxFoldersPerTenant: 20_000,
  maxDeletes: 2000,
  batch: 200,
}

export interface SweepResult {
  tenants: number
  scanned: number
  deleted: number
  /** Se llegó al tope de borrados: quedan carpetas para la próxima corrida. */
  truncated: boolean
}

export async function sweepOrphanAvatars(
  deps: PurgeDeps,
  limits: SweepLimits = SWEEP_LIMITS,
): Promise<SweepResult> {
  const out: SweepResult = { tenants: 0, scanned: 0, deleted: 0, truncated: false }
  if (!deps.storage.configured) return out
  const tenants = (await deps.storage.listFolders('', limits.maxTenants)).filter(isUuid)
  for (const tenantId of tenants) {
    const ids = (
      await deps.storage.listFolders(`${tenantId}/${AVATAR_FOLDER}`, limits.maxFoldersPerTenant)
    ).filter(isUuid)
    if (ids.length === 0) continue
    out.tenants++
    for (let i = 0; i < ids.length; i += limits.batch) {
      const chunk = ids.slice(i, i + limits.batch)
      out.scanned += chunk.length
      const { alive, used } = await deps.data.withSystem(async (tx) => ({
        alive: await existingLeads(tx, tenantId, chunk),
        used: new Set((await referencedAvatarKeys(tx, tenantId, chunk)).map(folderOfKey)),
      }))
      for (const id of chunk) {
        if (alive.has(id) || used.has(id)) continue
        if (out.deleted >= limits.maxDeletes) {
          out.truncated = true
          break
        }
        await deps.storage.deletePrefix(avatarFolder(tenantId, id))
        out.deleted++
      }
      if (out.truncated) break
    }
    if (out.truncated) break
  }
  if (out.deleted > 0 || out.truncated) {
    deps.logger.info(out, 'barrido de fotos de perfil huérfanas')
  }
  return out
}
