import { and, asc, eq, isNotNull, lt, or, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { messages } from '../../db/schema'

/*
 * RETENCIÓN del ARCHIVO de audio, dentro de la limpieza diaria (`jobs/index.ts`).
 *
 * Los audios y notas de voz (del cliente y los enviados) se guardan en la carpeta privada
 * `<tenant>/whatsapp/…`. A los `AUDIO_RETENTION_DAYS` (90 por defecto; 0 = nunca) el archivo y sus
 * versiones (AAC para el navegador, OGG para enviar) se borran del almacenamiento y la
 * transcripción (texto) SE CONSERVA: el mensaje queda con `media.expired = true`, `url` vacía y
 * sin `media_url`, y la Bandeja muestra la transcripción y «el audio ya no está disponible».
 *
 * Solo audios: la selección es por tipo del mensaje y NUNCA toca fotos, videos ni documentos.
 * Solo se borran claves bajo `<tenant>/whatsapp/` del MISMO tenant del mensaje. Si el borrado de
 * un archivo falla, el mensaje no se marca y se reintenta al día siguiente.
 */

const BATCH = 500
const FILE_FIELDS = ['url', 'playUrl', 'sendUrl'] as const

type Deps = Pick<AppDeps, 'data' | 'storage' | 'env' | 'logger'>

export interface AudioRetentionResult {
  expired: number
  files: number
  failed: number
}

interface Cursor {
  createdAt: string
  id: string
}

interface Candidate extends Cursor {
  tenantId: string
  media: unknown
  mediaUrl: string | null
}

function nextPage(deps: Deps, cutoff: Date, cursor: Cursor | null): Promise<Candidate[]> {
  return deps.data.withSystem((tx) =>
    tx
      .select({
        id: messages.id,
        createdAt: sql<string>`${messages.createdAt}::text`,
        tenantId: messages.tenantId,
        media: messages.media,
        mediaUrl: messages.mediaUrl,
      })
      .from(messages)
      .where(
        and(
          isNotNull(messages.mediaUrl),
          lt(messages.createdAt, cutoff),
          cursor
            ? sql`(${messages.createdAt}, ${messages.id}) > (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
            : undefined,
          or(sql`${messages.kind} in ('audio', 'voice')`, sql`${messages.mediaType} = 'audio'`),
        ),
      )
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .limit(BATCH),
  )
}

export async function purgeExpiredAudio(
  deps: Deps,
  now = new Date(),
): Promise<AudioRetentionResult> {
  const days = deps.env.AUDIO_RETENTION_DAYS
  const result: AudioRetentionResult = { expired: 0, files: 0, failed: 0 }
  if (days <= 0 || !deps.storage.configured) return result
  const cutoff = new Date(now.getTime() - days * 86_400_000)
  // Paginado por (fecha, id): los que fallan quedan para mañana sin bloquear a los siguientes.
  let after: Cursor | null = null
  for (;;) {
    const rows: Candidate[] = await nextPage(deps, cutoff, after)
    for (const row of rows) {
      const done = await expireOne(deps, row)
      if (done === null) result.failed += 1
      else {
        result.expired += 1
        result.files += done
      }
    }
    const last = rows.at(-1)
    if (!last || rows.length < BATCH) break
    after = { createdAt: last.createdAt, id: last.id }
  }
  return result
}

/** Archivos de audio del mensaje (original y versiones) bajo la carpeta privada de su tenant. */
function audioKeys(deps: Deps, tenantId: string, media: Record<string, unknown>, mediaUrl: string) {
  const keys = new Set<string>()
  for (const url of [mediaUrl, ...FILE_FIELDS.map((f) => media[f])]) {
    if (typeof url !== 'string' || !url) continue
    const key = deps.storage.keyFromUrl(url)
    if (key?.startsWith(`${tenantId}/whatsapp/`)) keys.add(key)
  }
  return [...keys]
}

/** Devuelve cuántos archivos borró, o null si no se pudo (se reintenta mañana). */
async function expireOne(deps: Deps, row: Candidate): Promise<number | null> {
  const media =
    row.media && typeof row.media === 'object' ? (row.media as Record<string, unknown>) : null
  const keys = audioKeys(deps, row.tenantId, media ?? {}, row.mediaUrl ?? '')
  try {
    for (const key of keys) await deps.storage.delete(key)
  } catch (err) {
    deps.logger.warn(
      { err: err instanceof Error ? err.message : String(err), messageId: row.id },
      'no se pudo borrar un audio vencido',
    )
    return null
  }
  await deps.data.withSystem((tx) =>
    tx
      .update(messages)
      .set({
        mediaUrl: null,
        ...(media
          ? { media: { ...media, url: '', playUrl: null, sendUrl: null, expired: true } }
          : {}),
      })
      .where(eq(messages.id, row.id)),
  )
  return keys.length
}
