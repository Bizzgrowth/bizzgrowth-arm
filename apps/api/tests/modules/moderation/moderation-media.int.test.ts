import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  MediaUploadResult,
  ModerationMediaItem,
  Paginated,
  PortalPropertyPage,
  PropertyDetail,
  PropertyMedia,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import {
  createMemoryQueue,
  MEDIA_JOB_NAMES,
  type MemoryQueue,
} from '../../../src/integrations/runtime'
import { scanReleased } from '../../../src/media-worker/backfill'
import type { NsfwClassifier } from '../../../src/media-worker/moderation'
import {
  processMediaJob,
  quarantineKeyOf,
  type WorkerDeps,
} from '../../../src/media-worker/processor'
import { usableMediaUrls } from '../../../src/modules/property-media/whatsapp'
import { urls } from '../../support/db/helpers'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'

/*
 * Moderación POSTERIOR de fotos y videos con ffmpeg real; el clasificador se SIMULA
 * con probabilidades fijas (no se usan imágenes explícitas reales):
 *  - Alta confianza (≥ 0,8): se oculta ese archivo (cuarentena privada, original guardado hasta
 *    que la plataforma revise) y la propiedad que lo use NO se publica (ver
 *    publication-block.int.test.ts) hasta quitarlo. Alerta para todos.
 *  - Confianza media: publicado con alerta (versiones públicas creadas en la misma pasada).
 *  - Sin clasificador: publicado con alerta solo para la plataforma.
 *  - Plataforma: revisar (confirma y borra el original), volver a mostrar (reproceso sin
 *    clasificar) u ocultar a mano lo publicado (se borran sus versiones públicas).
 *  - Migración 0291: lo que estaba "en revisión" se libera y el servicio `media` lo reprocesa.
 *  - SEC-08/09 en el flujo: lista disfrazada → 415 o `failed`; video demasiado largo → `failed`.
 */

let t: IntApp
let owner: ReturnType<typeof createSqlClient>
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let platform: Client
let queue: MemoryQueue
let work: string
let video: Uint8Array
const MARK = `modm${uniq()}`

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const HAS_FFMPEG = has('ffmpeg') && has('ffprobe')

const scores: number[] = []
const calls = { n: 0 }
const classifier: NsfwClassifier = {
  name: 'simulado',
  async score(rgb) {
    expect(rgb.length).toBe(384 * 384 * 3)
    calls.n++
    return scores.shift() ?? 0.05
  },
}
const workerDeps = (over: Partial<WorkerDeps> = {}): WorkerDeps => ({
  env: {
    MEDIA_VIDEO_PRESET: 'ultrafast',
    MEDIA_VIDEO_CRF: 30,
    MEDIA_FFMPEG_THREADS: 0,
    MEDIA_TMP_DIR: work,
    MODERATION_VIDEO_FRAMES: 3,
  },
  logger: t.deps.logger,
  storage: t.deps.storage,
  withSystem: (fn) => t.deps.data.withSystem(fn),
  hdrTonemap: false,
  classifier,
  ...over,
})
const fileOf = (key: string) => path.join(t.storageRoot, ...key.split('/'))
const publicDir = (tenantId: string, id: string) =>
  path.join(t.storageRoot, tenantId, 'properties', id)

async function upload(c: Client, bytes: Uint8Array, name = 'clip.mp4', type = 'video/mp4') {
  queue.clear()
  const form = new FormData()
  form.set('file', new File([bytes], name, { type }))
  return c.call<MediaUploadResult>('POST', '/v1/properties/media', { form })
}
const mediaOf = async (c: Client, id: string) =>
  (await c.get<PropertyMedia[]>(`/v1/properties/media?ids=${id}`)).body.data[0]

/** Sube y procesa un video con las probabilidades dadas (una por cuadro). */
async function processed(c: Client, tenantId: string, probs: number[], over?: Partial<WorkerDeps>) {
  const up = await upload(c, video)
  expect(up.status).toBe(201)
  const id = up.body.data.media?.id as string
  scores.push(...probs)
  expect(await processMediaJob(workerDeps(over), { mediaId: id, tenantId })).toBe('ready')
  return id
}

async function portalTitles(): Promise<string[]> {
  const res = await t.app.request(`/public/portal/properties?search=${MARK}&pageSize=48`)
  const body = (await res.json()) as { data: PortalPropertyPage }
  return body.data.items.map((p) => p.title)
}

const createProp = (c: Client, extra: Record<string, unknown>) =>
  c.post<PropertyDetail>('/v1/properties', {
    title: `${MARK} Casa con video`,
    propertyType: 'house',
    operationType: 'sale',
    price: 520_000_000,
    city: 'Envigado',
    state: 'Antioquia',
    images: ['/media/seed/apartamento-sala-01.webp'],
    status: 'active',
    ...extra,
  })

const mediaRow = async (id: string) => {
  const [r] = await t.admin<
    {
      moderation_status: string
      alert_status: string | null
      source_key: string | null
      thumb_key: string | null
      status: string
    }[]
  >`select moderation_status, alert_status, source_key, thumb_key, status
      from public.property_media where id = ${id}`
  return r
}

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN })
  queue = createMemoryQueue({ autoRun: false })
  t.deps.integrations.queue = queue
  work = await mkdtemp(path.join(tmpdir(), 'inmo-modm-work-'))
  owner = createSqlClient(urls().owner, { max: 1 })
  A = await registerTenant(t.app, `Multimedia A ${uniq()}`)
  B = await registerTenant(t.app, `Multimedia B ${uniq()}`)
  platform = await platformAdminClient(t, owner, `Multimedia Plataforma ${uniq()}`)
  if (HAS_FFMPEG) {
    const src = path.join(work, 'clip.mp4')
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi'],
      ...['-i', 'testsrc2=size=640x360:rate=15', '-t', '2', '-c:v', 'libx264'],
      ...['-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-y', src],
    ])
    video = readFileSync(src)
  }
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await rm(work, { recursive: true, force: true })
  await t.close()
})

describe.skipIf(!HAS_FFMPEG)('multimedia: solo lo adulto de alta confianza se oculta', () => {
  let hiddenId = ''
  let propWithHidden = ''

  it('alta confianza → se oculta el video y su propiedad no se publica ; alerta para ambos', async () => {
    calls.n = 0
    hiddenId = await processed(B.client, B.tenantId, [0.1, 0.93, 0.2])
    expect(calls.n).toBe(3)
    const m = await mediaOf(B.client, hiddenId)
    expect(m?.moderation?.status).toBe('rejected')
    expect(m?.moderation?.reason).toMatch(
      /parece contenido para adultos \(desnudos o contenido sexual\)/,
    )
    expect(m?.moderation?.reason).toMatch(/la propiedad no se publica mientras lo tenga/)
    expect(m?.moderation?.blocksPublication).toBe(true)
    expect(m?.moderation?.previewUrl).toBe(`/v1/properties/media/${hiddenId}/preview`)
    expect(m?.thumbUrl).toBeNull()
    expect(m?.hlsUrl).toBeNull()
    expect(existsSync(path.join(publicDir(B.tenantId, hiddenId), 'video.mp4'))).toBe(false)
    expect(existsSync(fileOf(quarantineKeyOf({ tenantId: B.tenantId, id: hiddenId })))).toBe(true)
    // Original conservado hasta que la plataforma lo revise (para poder restaurarlo).
    expect(await mediaRow(hiddenId)).toMatchObject({ alert_status: 'open' })
    expect((await mediaRow(hiddenId))?.source_key).not.toBeNull()
    // /media nunca sirve la cuarentena; la vista previa solo con sesión del mismo tenant.
    const direct = await t.app.request(
      `/media/${quarantineKeyOf({ tenantId: B.tenantId, id: hiddenId })}`,
    )
    expect(direct.status).toBe(404)
    const preview = await B.client.call('GET', `/v1/properties/media/${hiddenId}/preview`)
    expect(preview.status).toBe(200)
    expect(preview.headers.get('cache-control')).toMatch(/no-store/)
    expect((await A.client.call('GET', `/v1/properties/media/${hiddenId}/preview`)).status).toBe(
      404,
    )
    // la propiedad que lo usa no se publica; el asistente no envía el video.
    const prop = await createProp(B.client, { title: `${MARK} Con video oculto`, videos: [m?.url] })
    expect(prop.status).toBe(201)
    expect(prop.body.data.moderation?.status).toBe('blocked')
    propWithHidden = prop.body.data.id
    expect(await portalTitles()).not.toContain(`${MARK} Con video oculto`)
    const [view] = await t.su<{ n: number }[]>`
      select count(*)::int as n from public.public_catalog_properties where id = ${prop.body.data.id}`
    expect(view?.n).toBe(0)
    const usable = await t.deps.data.withSystem((tx) =>
      usableMediaUrls(tx, B.tenantId, [m?.url ?? '']),
    )
    expect(usable.size).toBe(0)
    // La plataforma la ve en sus alertas sin revisar, con su propiedad.
    const list = await platform.get<Paginated<ModerationMediaItem>>(
      `/platform/moderation/media?view=open&tenantId=${B.tenantId}`,
    )
    const item = list.body.data.items.find((i) => i.id === hiddenId)
    expect(item).toMatchObject({ status: 'rejected', alertStatus: 'open', restorable: true })
    expect(item?.score).toBeCloseTo(0.93, 2)
    expect(item?.properties.map((p) => p.title)).toEqual([`${MARK} Con video oculto`])
    expect(
      (await platform.call('GET', `/platform/moderation/media/${hiddenId}/preview`)).status,
    ).toBe(200)
  })

  it('volver a mostrar (fue un error): se procesa de nuevo sin clasificar y se publica', async () => {
    queue.clear()
    const res = await platform.post<ModerationMediaItem>(
      `/platform/moderation/media/${hiddenId}/decision`,
      { decision: 'unhide' },
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ status: 'approved', alertStatus: 'reviewed' })
    expect(queue.pending.map((j) => j.name)).toEqual([MEDIA_JOB_NAMES.video])
    calls.n = 0
    expect(await processMediaJob(workerDeps(), { mediaId: hiddenId, tenantId: B.tenantId })).toBe(
      'ready',
    )
    expect(calls.n).toBe(0)
    const after = await mediaOf(B.client, hiddenId)
    expect(after?.moderation).toMatchObject({ status: 'approved', previewUrl: null })
    // su propiedad se publica sola.
    expect(await portalTitles()).toContain(`${MARK} Con video oculto`)
    const prop = await B.client.get<PropertyDetail>(`/v1/properties/${propWithHidden}`)
    expect(prop.body.data.moderation?.status).toBe('approved')
    expect(after?.posterUrl).toMatch(/poster\.webp$/)
    expect(existsSync(fileOf(quarantineKeyOf({ tenantId: B.tenantId, id: hiddenId })))).toBe(false)
    const [audit] = await t.admin<{ actor_type: string }[]>`
      select actor_type from public.audit_log
       where entity_id = ${hiddenId} and action = 'property_media.moderation_unhidden'`
    expect(audit?.actor_type).toBe('platform')
  })

  it('revisada (confirmada): sale de la lista y se borra el original; ya no se puede mostrar', async () => {
    const id = await processed(A.client, A.tenantId, [0.95, 0.9, 0.85])
    const res = await platform.post<ModerationMediaItem>(
      `/platform/moderation/media/${id}/decision`,
      { decision: 'reviewed' },
    )
    expect(res.body.data).toMatchObject({
      status: 'rejected',
      alertStatus: 'reviewed',
      restorable: false,
    })
    expect((await mediaRow(id))?.source_key).toBeNull()
    expect(
      (await platform.post(`/platform/moderation/media/${id}/decision`, { decision: 'unhide' }))
        .status,
    ).toBe(409)
    const open = await platform.get<Paginated<ModerationMediaItem>>(
      `/platform/moderation/media?view=open&tenantId=${A.tenantId}`,
    )
    expect(open.body.data.items.map((i) => i.id)).not.toContain(id)
  })

  it('confianza media → publicada en la misma pasada, con alerta; la plataforma la oculta a mano', async () => {
    const id = await processed(B.client, B.tenantId, [0.55, 0.3, 0.1])
    const m = await mediaOf(B.client, id)
    expect(m?.moderation?.status).toBe('approved')
    expect(m?.moderation?.reason).toMatch(/podría tener contenido para adultos\. Sigue publicado/)
    expect(m?.moderation?.previewUrl).toBeNull()
    expect(m?.posterUrl).toMatch(/poster\.webp$/)
    expect(existsSync(path.join(publicDir(B.tenantId, id), 'video.mp4'))).toBe(true)
    expect(await mediaRow(id)).toMatchObject({ alert_status: 'open', source_key: null })
    const usable = await t.deps.data.withSystem((tx) =>
      usableMediaUrls(tx, B.tenantId, [m?.url ?? '']),
    )
    expect(usable.size).toBe(1)

    const noReason = await platform.post(`/platform/moderation/media/${id}/decision`, {
      decision: 'hide',
    })
    expect(noReason.status).toBe(400)
    const reason = 'El video muestra personas en ropa interior'
    const hidden = await platform.post<ModerationMediaItem>(
      `/platform/moderation/media/${id}/decision`,
      { decision: 'hide', reason },
    )
    expect(hidden.status).toBe(200)
    expect(hidden.body.data).toMatchObject({ status: 'rejected', alertStatus: 'reviewed', reason })
    expect(existsSync(path.join(publicDir(B.tenantId, id), 'video.mp4'))).toBe(false)
    expect(existsSync(fileOf(quarantineKeyOf({ tenantId: B.tenantId, id })))).toBe(true)
    const seen = await mediaOf(B.client, id)
    expect(seen?.moderation).toMatchObject({ status: 'rejected', reason })
    expect(seen?.hlsUrl).toBeNull()
    const gone = await t.deps.data.withSystem((tx) =>
      usableMediaUrls(tx, B.tenantId, [m?.url ?? '']),
    )
    expect(gone.size).toBe(0)
  })

  it('sin clasificador → publicado; alerta solo para la plataforma (sin aviso a la inmobiliaria)', async () => {
    const id = await processed(B.client, B.tenantId, [], { classifier: null })
    const m = await mediaOf(B.client, id)
    expect(m?.moderation).toMatchObject({ status: 'approved', reason: null, previewUrl: null })
    expect(m?.thumbUrl).toMatch(/thumb\.webp$/)
    expect((await mediaRow(id))?.alert_status).toBe('open')
  })

  it('probabilidad baja → publicada sin alerta', async () => {
    const id = await processed(B.client, B.tenantId, [0.06, 0.05, 0.07])
    expect((await mediaOf(B.client, id))?.moderation).toMatchObject({
      status: 'approved',
      reason: null,
    })
    expect((await mediaRow(id))?.alert_status).toBeNull()
  })

  it('la inmobiliaria no cambia la moderación ni la alerta de su archivo (SQL como app_user)', async () => {
    const id = await processed(B.client, B.tenantId, [0.9, 0.9, 0.9])
    const app = createSqlClient(urls().app, { max: 1 })
    try {
      await app.begin(async (sql) => {
        await sql`select set_config('app.tenant_id', ${B.tenantId}, true),
          set_config('app.user_id', ${B.userId}, true), set_config('app.role', 'admin', true)`
        await sql`update public.property_media set moderation_status = 'approved',
          alert_status = 'reviewed' where id = ${id}`
      })
    } finally {
      await app.end({ timeout: 5 })
    }
    expect(await mediaRow(id)).toMatchObject({
      moderation_status: 'rejected',
      alert_status: 'open',
    })
  })

  it('migración 0291: lo que estaba "en revisión" queda publicable y el servicio media lo reprocesa', async () => {
    const id = await processed(A.client, A.tenantId, [0.9, 0.9, 0.9])
    // Estado que deja la migración a un archivo de la antigua revisión (original + vista previa).
    await t.su`update public.property_media set moderation_status = 'approved', alert_status = 'open',
      status = 'processing', progress = 0, attempts = 0 where id = ${id}`
    const jobs = await scanReleased({ withSystem: (fn) => t.deps.data.withSystem(fn) })
    expect(jobs).toContainEqual({ mediaId: id, tenantId: A.tenantId, kind: 'video' })
    calls.n = 0
    expect(await processMediaJob(workerDeps(), { mediaId: id, tenantId: A.tenantId })).toBe('ready')
    expect(calls.n).toBe(0)
    const m = await mediaOf(A.client, id)
    expect(m?.moderation?.status).toBe('approved')
    expect(m?.posterUrl).toMatch(/poster\.webp$/)
    expect(existsSync(fileOf(quarantineKeyOf({ tenantId: A.tenantId, id })))).toBe(false)
    expect((await mediaRow(id))?.alert_status).toBe('open')
    const again = await scanReleased({ withSystem: (fn) => t.deps.data.withSystem(fn) })
    expect(again.map((j) => j.mediaId)).not.toContain(id)
  })

  it('SEC-09: un video más largo que el máximo se rechaza sin convertirlo', async () => {
    const up = await upload(B.client, video)
    const id = up.body.data.media?.id as string
    const deps = workerDeps()
    deps.env.MEDIA_VIDEO_MAX_SECONDS = 1
    expect(await processMediaJob(deps, { mediaId: id, tenantId: B.tenantId })).toBe('failed')
    expect((await mediaOf(B.client, id))?.error).toMatch(/demasiado largo/)
  })

  it('SEC-08: una lista HLS subida como video → 415; con cabecera ftyp falsa → failed', async () => {
    const playlist = new TextEncoder().encode(
      '#EXTM3U\n#EXTINF:1.0,\n/data/storage/otro-tenant/properties/x/video.mp4\n#EXT-X-ENDLIST\n',
    )
    const plain = await upload(B.client, playlist, 'lista.mp4')
    expect(plain.status).toBe(415)
    const disguised = Uint8Array.from([
      ...[0, 0, 0, 0x18],
      ...new TextEncoder().encode('ftypisom'),
      ...[0, 0, 2, 0],
      ...new TextEncoder().encode('isomiso2'),
      ...playlist,
    ])
    const up = await upload(B.client, disguised, 'disfrazado.mp4')
    expect(up.status).toBe(201)
    const id = up.body.data.media?.id as string
    expect(await processMediaJob(workerDeps(), { mediaId: id, tenantId: B.tenantId })).toBe(
      'failed',
    )
    expect((await mediaOf(B.client, id))?.error).toMatch(/dañado|no es un video|válido/)
  })
})
