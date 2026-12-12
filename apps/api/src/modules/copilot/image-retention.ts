import { COPILOT_IMAGES_DEFAULTS } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { copilotImageEvents } from '../../db/schema'
import { loadImagesConfig } from './actions/image-store'

/*
 * RETENCIÓN de las vistas previas (limpieza diaria): las que NUNCA se guardaron se conservan
 * `previewDays` días (Configuración › Copiloto › Imágenes con IA; 30 por defecto) y después se borra
 * su ARCHIVO; el registro queda (solo agregar) con el evento `expired` («vencida»). Nunca vencen las
 * guardadas en una publicación NI las versiones de su cadena (original → v1 → v2 → guardada): se
 * excluye toda versión que sea la guardada o un antepasado de ella.
 */

type Deps = Pick<AppDeps, 'data' | 'storage' | 'logger'>

const BATCH = 500

export async function purgeExpiredCopilotImages(
  deps: Deps,
  now: Date,
): Promise<{ expired: number; failed: number }> {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx.execute<{ id: string; tenant_id: string; storage_key: string }>(sql`
        WITH RECURSIVE kept AS (
          SELECT i.id, i.parent_id FROM public.copilot_images i
            JOIN public.copilot_image_events e ON e.image_id = i.id AND e.kind = 'saved'
          UNION
          SELECT p.id, p.parent_id FROM public.copilot_images p JOIN kept k ON p.id = k.parent_id
        )
        SELECT i.id, i.tenant_id::text AS tenant_id, i.storage_key
          FROM public.copilot_images i
          LEFT JOIN public.message_formats f
            ON f.tenant_id = i.tenant_id AND f.kind = 'copilot_images'
         WHERE i.storage_key IS NOT NULL
           AND i.status = 'preview'
           AND i.created_at < ${now.toISOString()}::timestamptz - make_interval(days => coalesce(
                 CASE WHEN (f.config ->> 'previewDays') ~ '^[0-9]+$'
                      THEN (f.config ->> 'previewDays')::int END,
                 ${COPILOT_IMAGES_DEFAULTS.previewDays}))
           AND i.id NOT IN (SELECT id FROM kept)
           AND NOT EXISTS (SELECT 1 FROM public.copilot_image_events x
                            WHERE x.image_id = i.id AND x.kind = 'expired')
         ORDER BY i.created_at
         LIMIT ${BATCH}`),
    { readOnly: true },
  )
  let expired = 0
  let failed = 0
  for (const r of rows) {
    try {
      await deps.storage.delete(r.storage_key)
      await deps.data.withSystem((tx) =>
        tx
          .insert(copilotImageEvents)
          .values({ tenantId: r.tenant_id, imageId: r.id, kind: 'expired' }),
      )
      expired++
    } catch (err) {
      failed++
      deps.logger.warn(
        { err: String(err), id: r.id },
        'copiloto: no se pudo vencer una vista previa',
      )
    }
  }
  return { expired, failed }
}

/*
 * RETENCIÓN de mosaicos y PDF (`photo_sheet`): no son versiones de una foto ni tienen fila en
 * la base; se guardan en `<tenant>/whatsapp/copilot-sheets/<AAAA-MM-DD>/` (carpeta por día) y la
 * limpieza diaria borra las carpetas de más de `previewDays` días de CADA inmobiliaria [S: misma
 * retención que las vistas previas no guardadas; el mosaico se regenera sin costo cuando se pide].
 */
export const SHEETS_FOLDER = 'whatsapp/copilot-sheets'
const DAY_FOLDER = /^(\d{4})-(\d{2})-(\d{2})$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function sheetsKey(tenantId: string, now: Date, file: string): string {
  return `${tenantId}/${SHEETS_FOLDER}/${now.toISOString().slice(0, 10)}/${file}`
}

export async function purgeExpiredCopilotSheets(
  deps: Pick<AppDeps, 'data' | 'storage' | 'logger'>,
  now: Date,
): Promise<{ expired: number; failed: number }> {
  const out = { expired: 0, failed: 0 }
  if (!deps.storage.configured) return out
  const tenants = (await deps.storage.listFolders('', 5000)).filter((t) => UUID.test(t))
  for (const tenantId of tenants) {
    const days = await deps.storage.listFolders(`${tenantId}/${SHEETS_FOLDER}`, 5000)
    if (days.length === 0) continue
    const { previewDays } = await loadImagesConfig(deps, tenantId)
    for (const day of days) {
      const m = DAY_FOLDER.exec(day)
      if (!m) continue
      const born = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
      if (now.getTime() - born < previewDays * 86_400_000) continue
      try {
        await deps.storage.deletePrefix(`${tenantId}/${SHEETS_FOLDER}/${day}`)
        out.expired++
      } catch (err) {
        out.failed++
        deps.logger.warn(
          { err: String(err), tenantId, day },
          'copiloto: no se pudo vencer un mosaico',
        )
      }
    }
  }
  return out
}
