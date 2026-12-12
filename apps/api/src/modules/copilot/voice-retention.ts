import { and, asc, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { copilotMessages } from '../../db/schema'
import { siblingKey } from '../../media-worker/message/plan'

/*
 * () — RETENCIÓN de las NOTAS DE VOZ del copiloto, dentro de la limpieza
 * diaria (`jobs/index.ts`), con los mismos `AUDIO_RETENTION_DAYS` (90; 0 = nunca) que el audio de la
 * Bandeja (`messaging/audio-retention.ts`).
 *
 * El audio de una persona autorizada vive en `copilot_messages.attachment` (`{type:'voice', url,
 * mime, size}`) apuntando a la carpeta privada `<tenant>/whatsapp/…`. Vencido: se borra el archivo
 * (y su versión AAC `-play.m4a`) y el adjunto queda `expired = true` con `url` vacía; la
 * transcripción (`text`) SE CONSERVA y la Bandeja › Copiloto la muestra con «el audio ya no está
 * disponible». La bitácora es de solo agregar (0486): el marcado lo hace la función SECURITY
 * DEFINER `copilot_expire_voice` (0496), que solo toca adjuntos de voz. Solo se borran claves bajo
 * `<tenant>/whatsapp/` del MISMO tenant de la fila; si el borrado falla la fila no se marca y se
 * reintenta al día siguiente.
 */

const BATCH = 200
export const COPILOT_PLAY_SUFFIX = 'play.m4a'

type Deps = Pick<AppDeps, 'data' | 'storage' | 'env' | 'logger'>

export interface VoiceRetentionResult {
  expired: number
  files: number
  failed: number
}

interface Candidate {
  id: string
  createdAt: string
  tenantId: string
  url: string
}

function nextPage(deps: Deps, cutoff: Date, after: Pick<Candidate, 'id' | 'createdAt'> | null) {
  return deps.data.withSystem((tx) =>
    tx
      .select({
        id: copilotMessages.id,
        createdAt: sql<string>`${copilotMessages.createdAt}::text`,
        tenantId: copilotMessages.tenantId,
        url: sql<string>`${copilotMessages.attachment} ->> 'url'`,
      })
      .from(copilotMessages)
      .where(
        and(
          sql`${copilotMessages.attachment} ->> 'type' = 'voice'`,
          sql`coalesce(${copilotMessages.attachment} ->> 'expired', 'false') <> 'true'`,
          sql`${copilotMessages.createdAt} < ${cutoff.toISOString()}::timestamptz`,
          after
            ? sql`(${copilotMessages.createdAt}, ${copilotMessages.id}) > (${after.createdAt}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(asc(copilotMessages.createdAt), asc(copilotMessages.id))
      .limit(BATCH),
  )
}

/** Archivos del audio (original y AAC) bajo la carpeta privada del tenant de la fila. */
function keysOf(deps: Deps, row: Candidate): string[] {
  const key = row.url ? deps.storage.keyFromUrl(row.url) : null
  if (!key?.startsWith(`${row.tenantId}/whatsapp/`)) return []
  return [key, siblingKey(key, COPILOT_PLAY_SUFFIX)]
}

export async function purgeExpiredCopilotVoice(
  deps: Deps,
  now = new Date(),
): Promise<VoiceRetentionResult> {
  const days = deps.env.AUDIO_RETENTION_DAYS
  const result: VoiceRetentionResult = { expired: 0, files: 0, failed: 0 }
  if (days <= 0 || !deps.storage.configured) return result
  const cutoff = new Date(now.getTime() - days * 86_400_000)
  let after: Pick<Candidate, 'id' | 'createdAt'> | null = null
  for (;;) {
    const rows: Candidate[] = await nextPage(deps, cutoff, after)
    const done: string[] = []
    for (const row of rows) {
      const keys = keysOf(deps, row)
      try {
        for (const key of keys) await deps.storage.delete(key)
        done.push(row.id)
        result.files += keys.length
      } catch (err) {
        result.failed += 1
        deps.logger.warn(
          { err: err instanceof Error ? err.message : String(err), messageId: row.id },
          'no se pudo borrar una nota de voz vencida del copiloto',
        )
      }
    }
    if (done.length) {
      const marked = await deps.data.withSystem((tx) =>
        tx.execute<{ n: number } & Record<string, unknown>>(
          sql`select public.copilot_expire_voice(${sql.param(done)}::uuid[]) as n`,
        ),
      )
      result.expired += Number([...marked][0]?.n ?? 0)
    }
    const last = rows.at(-1)
    if (!last || rows.length < BATCH) break
    after = { id: last.id, createdAt: last.createdAt }
  }
  return result
}
