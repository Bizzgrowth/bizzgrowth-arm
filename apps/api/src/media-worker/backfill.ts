import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../db/client'
import { propertyMedia, type StoredMediaVariant } from '../db/schema'
import type { Logger } from '../lib/logger'
import { sniffContainer } from './limits'
import {
  createHls,
  createWidthVariants,
  hlsFolderOf,
  type RenditionDeps,
  withOriginal,
} from './renditions'
import { ffprobe, MediaError, vipsDimensions, vipsPages } from './tools'

/*
 * Relleno de versiones livianas para lo que YA existe, sin bloquear la API:
 *  1. `scanBackfill` (cola `media-backfill`, al arrancar el servicio, a diario y con
 *     `npm run media:backfill`): registra en `property_media` las fotos de `properties.images`
 *     que no tienen fila (fotos del seed `/media/seed/*` y URLs heredadas del propio tenant) y
 *     devuelve los archivos listos sin versiones por ancho o sin HLS.
 *  2. `processVariantsJob` (cola `media-variants`, un trabajo por archivo): genera lo que falte.
 * Idempotente: lo ya generado no se rehace (fotos del seed compartidas entre tenants incluidas).
 * Nunca toca el original ni cambia `url` (lo que guardan las propiedades).
 */

export interface BackfillDeps extends RenditionDeps {
  logger: Logger
  withSystem: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>
  env: RenditionDeps['env'] & { MEDIA_TMP_DIR?: string }
}

export interface VariantsJob {
  mediaId: string
  tenantId: string
  kind: 'image' | 'video'
}

/**
 * Clave heredada que se puede procesar: fotos del seed o de propiedades del propio tenant (nunca
 * de otro tenant, logos, documentos ni originales privados).
 */
export function backfillableKey(key: string | null, tenantId: string): key is string {
  if (!key) return false
  if (!(key.startsWith('seed/') || key.startsWith(`${tenantId}/properties/`))) return false
  if (/\/source\.[^/]+$/.test(key)) return false
  // Las propias versiones (`…/variants/x-640.webp`, `image-640.webp`) no son fotos nuevas.
  return !/\/variants\//.test(key) && !/-(?:320|480|640|960|1280|2560)\.webp$/.test(key)
}

/**
 * (post-moderación): fotos/videos que estaban "en revisión" (sin versiones públicas, con el
 * original conservado) y que la migración 0291 dejó publicables (`approved` + `processing`, con
 * la vista previa privada aún como miniatura). Hay que procesarlos de nuevo (sin clasificar)
 * para crear sus versiones públicas; el trabajo normal (`media-image`/`media-video`) lo hace.
 */
export async function scanReleased(
  deps: Pick<BackfillDeps, 'withSystem'>,
  limit = 500,
): Promise<VariantsJob[]> {
  const rows = await deps.withSystem((tx) =>
    tx
      .select({ id: propertyMedia.id, tenantId: propertyMedia.tenantId, kind: propertyMedia.kind })
      .from(propertyMedia)
      .where(
        and(
          eq(propertyMedia.status, 'processing'),
          eq(propertyMedia.moderationStatus, 'approved'),
          sql`${propertyMedia.sourceKey} is not null`,
          sql`${propertyMedia.thumbKey} like '%/quarantine/%'`,
        ),
      )
      .orderBy(propertyMedia.createdAt)
      .limit(limit),
  )
  return rows.map((r) => ({
    mediaId: r.id,
    tenantId: r.tenantId,
    kind: r.kind === 'video' ? 'video' : 'image',
  }))
}

/**
 * Registra fotos heredadas y lista lo pendiente. `limit` acota cada pasada (el servicio vuelve a
 * encolar el escaneo si quedó trabajo).
 */
export async function scanBackfill(
  deps: Pick<BackfillDeps, 'storage' | 'withSystem' | 'logger'>,
  limit = 500,
): Promise<{ registered: number; skipped: number; jobs: VariantsJob[]; more: boolean }> {
  const legacy = await deps.withSystem((tx) =>
    tx.execute<{ tenant_id: string; url: string }>(sql`
      select distinct p.tenant_id, u.url
      from properties p cross join lateral unnest(p.images) as u(url)
      where not exists (
        select 1 from property_media m where m.tenant_id = p.tenant_id and m.url = u.url
      )
      limit ${limit}
    `),
  )
  let registered = 0
  let skipped = 0
  for (const { tenant_id: tenantId, url } of legacy) {
    const key = deps.storage.keyFromUrl(url)
    const info = backfillableKey(key, tenantId) ? await deps.storage.stat(key) : null
    if (!key || !info?.contentType.startsWith('image/')) {
      skipped++
      continue
    }
    const inserted = await deps.withSystem((tx) =>
      tx
        .insert(propertyMedia)
        .values({
          tenantId,
          kind: 'image',
          // Lista desde ya (la foto existe y se ve); las versiones llegan con el trabajo.
          status: 'ready',
          url,
          storageKey: key,
          mimeType: info.contentType,
          sizeBytes: info.size,
          outputBytes: info.size,
          progress: 100,
          processedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning({ id: propertyMedia.id }),
    )
    registered += inserted.length
  }

  const pending = await deps.withSystem((tx) =>
    tx
      .select({ id: propertyMedia.id, tenantId: propertyMedia.tenantId, kind: propertyMedia.kind })
      .from(propertyMedia)
      .where(
        and(
          eq(propertyMedia.status, 'ready'),
          // lo que no está aprobado no tiene versiones públicas (cuarentena).
          eq(propertyMedia.moderationStatus, 'approved'),
          // Con `error` en una fila lista = el relleno ya falló con ese archivo (dañado): no se
          // reintenta en cada escaneo.
          isNull(propertyMedia.error),
          sql`(
            (${propertyMedia.kind} = 'image' and ${propertyMedia.variants} = '[]'::jsonb)
            or (${propertyMedia.kind} = 'video' and (${propertyMedia.hlsKey} is null
              or (${propertyMedia.variants} = '[]'::jsonb and ${propertyMedia.posterKey} is not null)))
          )`,
        ),
      )
      // Fotos primero (son muchas y rápidas); videos después.
      .orderBy(sql`${propertyMedia.kind} = 'video'`, propertyMedia.createdAt)
      .limit(limit),
  )
  return {
    registered,
    skipped,
    jobs: pending.map((r) => ({
      mediaId: r.id,
      tenantId: r.tenantId,
      kind: r.kind === 'video' ? 'video' : 'image',
    })),
    // Otra pasada solo si esta avanzó (si todo lo heredado se saltó, no hay bucle).
    more: (legacy.length >= limit && registered > 0) || pending.length >= limit,
  }
}

type Row = typeof propertyMedia.$inferSelect

/** Genera las versiones que le falten a un archivo listo. */
export async function processVariantsJob(
  deps: BackfillDeps,
  job: Pick<VariantsJob, 'mediaId' | 'tenantId'>,
): Promise<'done' | 'skipped' | 'failed'> {
  const log = deps.logger.child({ mediaId: job.mediaId, tenantId: job.tenantId })
  const row: Row | undefined = await deps.withSystem(async (tx) => {
    const [r] = await tx
      .select()
      .from(propertyMedia)
      .where(
        and(
          eq(propertyMedia.id, job.mediaId),
          eq(propertyMedia.tenantId, job.tenantId),
          eq(propertyMedia.status, 'ready'),
          eq(propertyMedia.moderationStatus, 'approved'),
        ),
      )
    return r
  })
  if (!row) return 'skipped'

  const tmpRoot = deps.env.MEDIA_TMP_DIR || tmpdir()
  await mkdir(tmpRoot, { recursive: true })
  const work = await mkdtemp(path.join(tmpRoot, 'variants-'))
  const created: { keys: string[]; hls: string | null } = { keys: [], hls: null }
  const started = Date.now()
  try {
    const values: Partial<typeof propertyMedia.$inferInsert> = {}
    if (row.kind === 'image' && row.variants.length === 0) {
      const src = await deps.storage.toLocalFile(row.storageKey, work)
      try {
        let dims: { width: number; height: number }
        let pages: number
        try {
          dims = await vipsDimensions(src.path)
          pages = await vipsPages(src.path)
        } catch (err) {
          throw new MediaError('No se pudo leer la imagen', String(err))
        }
        const variants = await createWidthVariants(deps, {
          input: src.path,
          src: dims,
          key: row.storageKey,
          work,
          animated: pages > 1,
        })
        created.keys.push(...variants.map((v) => v.key))
        values.variants = withOriginal(variants, { key: row.storageKey, ...dims })
        values.width = row.width ?? dims.width
        values.height = row.height ?? dims.height
        // Las fotos heredadas no tenían miniatura: la de 640 (o la mayor disponible).
        if (!row.thumbKey) {
          values.thumbKey =
            (variants.find((v) => v.width === 640) ?? variants.at(-1))?.key ?? row.storageKey
        }
      } finally {
        await src.cleanup().catch(() => {})
      }
    }
    if (row.kind === 'video') {
      if (!row.hlsKey) {
        const src = await deps.storage.toLocalFile(row.storageKey, work)
        try {
          // SEC-08: formato según la firma real (heredados pueden no ser MP4).
          const head = await deps.storage.readHead(row.storageKey, 4096)
          const sniff = head ? sniffContainer(head) : null
          if (sniff?.kind !== 'video') throw new MediaError('El archivo no es un video válido')
          const probe = await ffprobe(src.path, { demuxer: sniff.demuxer })
          values.hlsKey = await createHls(deps, {
            demuxer: sniff.demuxer,
            input: src.path,
            src: { width: probe.width, height: probe.height },
            hasAudio: probe.hasAudio,
            durationSec: probe.durationSec,
            videoKey: row.storageKey,
            work,
          })
          created.hls = values.hlsKey
        } finally {
          await src.cleanup().catch(() => {})
        }
      }
      if (row.variants.length === 0 && row.posterKey) {
        const poster = await deps.storage.toLocalFile(row.posterKey, work)
        try {
          const dims = await vipsDimensions(poster.path)
          const variants: StoredMediaVariant[] = await createWidthVariants(deps, {
            input: poster.path,
            src: dims,
            key: row.posterKey,
            work,
          })
          created.keys.push(...variants.map((v) => v.key))
          values.variants = withOriginal(variants, { key: row.posterKey, ...dims })
        } finally {
          await poster.cleanup().catch(() => {})
        }
      }
    }
    if (Object.keys(values).length === 0) return 'skipped'

    const saved = await deps.withSystem((tx) =>
      tx
        .update(propertyMedia)
        .set(values)
        .where(and(eq(propertyMedia.id, row.id), eq(propertyMedia.status, 'ready')))
        .returning({ id: propertyMedia.id }),
    )
    if (saved.length === 0) {
      // Lo borraron mientras se generaba: se quitan las versiones nuevas (salvo las del seed,
      // que comparten todos los tenants).
      await cleanup(deps, row, created)
      return 'skipped'
    }
    log.info({ kind: row.kind, ms: Date.now() - started }, 'versiones livianas generadas')
    return 'done'
  } catch (err) {
    await cleanup(deps, row, created)
    if (err instanceof MediaError) {
      log.warn({ err: err.detail ?? err.message }, 'no se pudieron generar las versiones')
      // Marca para no reintentar en cada escaneo; el archivo sigue sirviéndose tal cual.
      await deps.withSystem((tx) =>
        tx
          .update(propertyMedia)
          .set({ error: err.message })
          .where(and(eq(propertyMedia.id, row.id), eq(propertyMedia.status, 'ready'))),
      )
      return 'failed'
    }
    throw err
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

async function cleanup(
  deps: Pick<BackfillDeps, 'storage'>,
  row: Pick<Row, 'tenantId'>,
  created: { keys: string[]; hls: string | null },
) {
  const own = created.keys.filter((k) => k.startsWith(`${row.tenantId}/`))
  await Promise.allSettled([
    ...own.map((k) => deps.storage.delete(k)),
    ...(created.hls ? [deps.storage.deletePrefix(hlsFolderOf(created.hls))] : []),
  ])
}
