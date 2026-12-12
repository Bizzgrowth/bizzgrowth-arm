/**
 * Encola el relleno de versiones livianas (fotos por ancho y video HLS) y, con `--wait`, espera a
 * que el servicio `media` termine mostrando el avance. No procesa nada en este proceso: el
 * trabajo lo hace el servicio `media` (ffmpeg + libvips) en segundo plano, por pg-boss.
 *
 *   Desarrollo:  npm run dev:media-backfill            (raíz; dentro del contenedor `media`)
 *   Directo:     npm run media:backfill -- --wait      (apps/api, con DATABASE_MEDIA_URL)
 *   Producción:  docker compose exec media node dist/media-backfill.mjs --wait
 */
import { and, eq, isNull, sql } from 'drizzle-orm'
import { PgBoss } from 'pg-boss'
import { resolveSecretFiles } from '../config/secret-files'
import { createDb } from '../db/client'
import { propertyMedia } from '../db/schema'
import { MEDIA_JOB_NAMES } from '../integrations/runtime'
import { ensureMediaQueues } from '../jobs/media-queues'

// Rol del servicio (app_media). DATABASE_ADMIN_URL solo como respaldo fuera de Docker.
const secretEnv = resolveSecretFiles()
const url = secretEnv.DATABASE_MEDIA_URL || secretEnv.DATABASE_ADMIN_URL
if (!url) {
  console.error('[relleno] falta DATABASE_MEDIA_URL')
  process.exit(1)
}
const wait = process.argv.includes('--wait')
/** Espera máxima de `--wait` (minutos). */
const maxMinutes = 60

const boss = new PgBoss({
  connectionString: url,
  schema: 'pgboss',
  createSchema: false,
  // Solo encola y consulta (como el servicio media): el esquema y el mantenimiento son de la API.
  migrate: false,
  supervise: false,
  schedule: false,
  max: 2,
  application_name: 'inmobiliaria-media-backfill',
})
boss.on('error', (err: unknown) => console.error('[relleno] pg-boss', err))
await boss.start()
await ensureMediaQueues(boss)
const id = await boss.send(MEDIA_JOB_NAMES.backfill, {})
console.log(
  id
    ? `[relleno] escaneo encolado (${id}); lo procesa el servicio media`
    : '[relleno] ya hay un escaneo en cola o en curso',
)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = Date.now() + maxMinutes * 60_000
if (wait) {
  // Primero, que el servicio termine el escaneo (registra las fotos heredadas y encola).
  if (id) {
    for (;;) {
      const job = await boss.getJobById(MEDIA_JOB_NAMES.backfill, id)
      if (!job || job.state === 'completed' || job.state === 'failed') break
      if (Date.now() > until) break
      await sleep(2000)
    }
  } else {
    await sleep(10_000)
  }
}
await boss.stop({ graceful: false })

if (wait) {
  const db = createDb(url, { max: 1 })
  const pending = async () => {
    const [r] = await db.db
      .select({
        images: sql<number>`count(*) filter (where ${propertyMedia.kind} = 'image')::int`,
        videos: sql<number>`count(*) filter (where ${propertyMedia.kind} = 'video')::int`,
      })
      .from(propertyMedia)
      .where(
        and(
          eq(propertyMedia.status, 'ready'),
          isNull(propertyMedia.error),
          // Mismo criterio que `scanBackfill`.
          sql`((${propertyMedia.kind} = 'image' and ${propertyMedia.variants} = '[]'::jsonb)
            or (${propertyMedia.kind} = 'video' and (${propertyMedia.hlsKey} is null
              or (${propertyMedia.variants} = '[]'::jsonb and ${propertyMedia.posterKey} is not null))))`,
        ),
      )
    return r ?? { images: 0, videos: 0 }
  }
  const legacy = async () => {
    const rows = await db.db.execute<{ n: number }>(sql`
      select count(*)::int as n from properties p cross join lateral unnest(p.images) as u(url)
      where not exists (select 1 from property_media m where m.tenant_id = p.tenant_id and m.url = u.url)`)
    return rows[0]?.n ?? 0
  }
  let last = ''
  for (;;) {
    const p = await pending()
    const l = await legacy()
    const line = `[relleno] pendientes: ${p.images} fotos, ${p.videos} videos, ${l} fotos sin registrar`
    if (line !== last) console.log(line)
    last = line
    if (p.images + p.videos === 0) break
    if (Date.now() > until) {
      console.log('[relleno] se dejó de esperar; el servicio media sigue en segundo plano')
      break
    }
    await sleep(5000)
  }
  await db.close()
}
process.exit(0)
