import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  MediaUploadResult,
  ModerationMediaItem,
  ModerationPropertySummary,
  Paginated,
  PortalPropertyPage,
  PropertyDetail,
  PropertyListItem,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import { createMemoryQueue } from '../../../src/integrations/runtime'
import { MEDIA_DB_ROLE } from '../../../src/jobs/media-access'
import type { NsfwClassifier } from '../../../src/media-worker/moderation'
import { processMediaJob, type WorkerDeps } from '../../../src/media-worker/processor'
import { propertyStatuses } from '../../../src/modules/messaging/property-availability'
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
 * Bloqueo de publicación por contenido adulto: si se detecta algo adulto en las imágenes se
 * cancela la publicación; si no, se publica sin que nadie deba aprobar. Con 2 inmobiliarias contra PostgreSQL real:
 *  - Foto/video adulto de ALTA confianza → la PROPIEDAD no se publica (`blocked`): fuera del
 *    portal, del sitemap, de la búsqueda del asistente y de Wasi (pedido de sincronización), con
 *    aviso y la foto señalada en la ficha y en la lista. La otra inmobiliaria no se ve afectada.
 *  - Quitarla o reemplazarla → se publica SOLA. La plataforma "vuelve a mostrar" → también.
 *  - Confianza media → publicada con alerta. Nadie fuerza el estado a mano (ni por SQL).
 * El servicio `media` se simula con su rol real (`app_media`) o se ejecuta con ffmpeg real y el
 * clasificador simulado (no se usan imágenes explícitas reales).
 */

let t: IntApp
let owner: ReturnType<typeof createSqlClient>
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let platform: Client
let work: string
let png: Uint8Array
let video: Uint8Array
const MARK = `blq${uniq()}`
const SEED = '/media/seed/apartamento-sala-01.webp'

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
const classifier: NsfwClassifier = {
  name: 'simulado',
  async score() {
    return scores.shift() ?? 0.05
  },
}

async function upload(c: Client, bytes: Uint8Array, name: string, type: string) {
  const form = new FormData()
  form.set('file', new File([bytes], name, { type }))
  const res = await c.call<MediaUploadResult>('POST', '/v1/properties/media', { form })
  expect(res.status).toBe(201)
  const media = res.body.data.media
  if (!media) throw new Error('sin multimedia')
  return { id: media.id, url: media.url }
}

/**
 * Lo que guarda el servicio `media` (con SU rol, `app_media`) al clasificar una foto: alta
 * confianza → oculta con vista previa privada e impide publicar; media → publicable con alerta.
 */
async function classifyAs(id: string, tenantId: string, level: 'adult' | 'medium') {
  const adult = level === 'adult'
  await t.su.begin(async (tx) => {
    await tx.unsafe(`set local role ${MEDIA_DB_ROLE}`)
    await tx`update public.property_media set status = 'ready', progress = 100,
      moderation_status = ${adult ? 'rejected' : 'approved'},
      moderation_score = ${adult ? 0.95 : 0.55}, alert_status = 'open',
      blocks_publication = ${adult},
      thumb_key = ${adult ? `${tenantId}/quarantine/${id}/preview.webp` : null},
      moderation_reason = ${adult ? 'La foto parece contenido para adultos' : 'La foto podría tener contenido para adultos'}
      where id = ${id}`
  })
}

const createProp = (c: Client, title: string, extra: Record<string, unknown> = {}) =>
  c.post<PropertyDetail>('/v1/properties', {
    title: `${MARK} ${title}`,
    propertyType: 'apartment',
    operationType: 'sale',
    price: 480_000_000,
    city: 'Medellín',
    state: 'Antioquia',
    images: [SEED],
    status: 'active',
    ...extra,
  })

async function portalTitles(): Promise<string[]> {
  const res = await t.app.request(`/public/portal/properties?search=${MARK}&pageSize=48`)
  const body = (await res.json()) as { data: PortalPropertyPage }
  return body.data.items.map((p) => p.title)
}

async function sitemap(): Promise<string> {
  return (await t.app.request('/seo/sitemap.xml')).text()
}

const botStatus = async (tenantId: string, id: string) =>
  (await t.deps.data.withSystem((tx) => propertyStatuses(tx, tenantId, [id]))).get(id)

/** Búsqueda del asistente (misma función que `/bot/search-properties`). */
async function botSearch(tenantId: string): Promise<string[]> {
  const rows = await t.su<{ id: string }[]>`
    select id from public.properties_flexible_filter(${tenantId}::uuid)`
  return rows.map((r) => r.id)
}

const moderationOf = async (id: string) =>
  (
    await t.su<{ moderation_status: string }[]>`
      select moderation_status from public.properties where id = ${id}`
  )[0]?.moderation_status

const syncRequests = async (id: string) =>
  (
    await t.su<{ n: number }[]>`
      select count(*)::int as n from public.outbox_events
       where type = 'external_sync.requested' and payload->>'entityId' = ${id}`
  )[0]?.n ?? 0

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN })
  t.deps.integrations.queue = createMemoryQueue({ autoRun: false })
  work = await mkdtemp(path.join(tmpdir(), 'inmo-blq-'))
  owner = createSqlClient(urls().owner, { max: 1 })
  A = await registerTenant(t.app, `Bloqueo A ${uniq()}`)
  B = await registerTenant(t.app, `Bloqueo B ${uniq()}`)
  platform = await platformAdminClient(t, owner, `Bloqueo Plataforma ${uniq()}`)
  // B tiene Wasi con sincronización automática: cada cambio de publicación pide sincronizar.
  await t.su`insert into public.integration_settings (tenant_id, kind, enabled, config, secrets_encrypted)
    values (${B.tenantId}, 'wasi', true, ${t.su.json({ sync_enabled: true })}, 'cifrado-de-prueba')`
  if (HAS_FFMPEG) {
    const pngPath = path.join(work, 'foto.png')
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=teal:s=96x64'],
      ...['-frames:v', '1', '-y', pngPath],
    ])
    png = readFileSync(pngPath)
    const clip = path.join(work, 'clip.mp4')
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi'],
      ...['-i', 'testsrc2=size=320x180:rate=15', '-t', '2', '-c:v', 'libx264'],
      ...['-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-y', clip],
    ])
    video = readFileSync(clip)
  }
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await rm(work, { recursive: true, force: true })
  await t.close()
})

describe.skipIf(!HAS_FFMPEG)('Una foto para adultos impide publicar la propiedad', () => {
  let propA = ''
  let propB = ''
  let photo = { id: '', url: '' }

  it('alta confianza → la propiedad de B sale del portal, sitemap, asistente y Wasi; A sigue', async () => {
    const a = await createProp(A.client, 'Apartamento de A')
    expect(a.status).toBe(201)
    propA = a.body.data.id
    photo = await upload(B.client, png, 'balcon.png', 'image/png')
    const b = await createProp(B.client, 'Apartamento de B', { images: [SEED, photo.url] })
    expect(b.status).toBe(201)
    propB = b.body.data.id
    expect(b.body.data.moderation?.status).toBe('approved')
    expect(await portalTitles()).toEqual(
      expect.arrayContaining([`${MARK} Apartamento de A`, `${MARK} Apartamento de B`]),
    )
    const before = await syncRequests(propB)

    await classifyAs(photo.id, B.tenantId, 'adult')

    expect(await moderationOf(propB)).toBe('blocked')
    expect(await moderationOf(propA)).toBe('approved')
    expect(await portalTitles()).toEqual([`${MARK} Apartamento de A`])
    const xml = await sitemap()
    expect(xml).toContain(propA)
    expect(xml).not.toContain(propB)
    expect(await botStatus(B.tenantId, propB)).toBe('hidden')
    expect(await botStatus(A.tenantId, propA)).toBe('active')
    expect(await botSearch(B.tenantId)).not.toContain(propB)
    expect(await botSearch(A.tenantId)).toContain(propA)
    // Wasi: el trigger pide sincronizar (la vista pública ya no la incluye → se retira).
    expect(await syncRequests(propB)).toBe(before + 1)
    const [view] = await t.su<{ n: number }[]>`
      select count(*)::int as n from public.public_catalog_properties where id = ${propB}`
    expect(view?.n).toBe(0)

    // Ficha y lista de B: aviso con la foto señalada (vista previa privada).
    const detail = await B.client.get<PropertyDetail>(`/v1/properties/${propB}`)
    expect(detail.body.data.moderation).toMatchObject({
      status: 'blocked',
      reason: null,
      blockedMedia: [
        { id: photo.id, kind: 'image', previewUrl: `/v1/properties/media/${photo.id}/preview` },
      ],
    })
    const tile = detail.body.data.media.find((m) => m.id === photo.id)
    expect(tile?.moderation).toMatchObject({ status: 'rejected', blocksPublication: true })
    const list = await B.client.get<Paginated<PropertyListItem>>(
      `/v1/properties?search=${MARK}&pageSize=10`,
    )
    const item = list.body.data.items.find((p) => p.id === propB)
    expect(item?.moderation?.status).toBe('blocked')
    expect(item?.moderation?.blockedMedia.map((m) => m.id)).toEqual([photo.id])
    // A no ve nada de B (ni la ficha ni la vista previa).
    expect((await A.client.get(`/v1/properties/${propB}`)).status).toBe(404)
    expect((await A.client.call('GET', `/v1/properties/media/${photo.id}/preview`)).status).toBe(
      404,
    )

    // Plataforma: alerta sin revisar de la foto (impide publicar) y la propiedad en «Ocultas».
    const media = await platform.get<Paginated<ModerationMediaItem>>(
      `/platform/moderation/media?view=open&tenantId=${B.tenantId}`,
    )
    expect(media.body.data.items.find((i) => i.id === photo.id)).toMatchObject({
      status: 'rejected',
      blocksPublication: true,
      properties: [{ id: propB, title: `${MARK} Apartamento de B` }],
    })
    const hidden = await platform.get<Paginated<ModerationPropertySummary>>(
      `/platform/moderation/properties?view=hidden&tenantId=${B.tenantId}`,
    )
    expect(hidden.body.data.items.find((p) => p.id === propB)?.moderation.status).toBe('blocked')
  })

  it('quitar la foto → se publica sola (sin aprobación); volver a ponerla → no se publica', async () => {
    const removed = await B.client.patch<PropertyDetail>(`/v1/properties/${propB}`, {
      images: [SEED],
    })
    expect(removed.status).toBe(200)
    expect(removed.body.data.moderation).toMatchObject({ status: 'approved', blockedMedia: [] })
    expect(await portalTitles()).toContain(`${MARK} Apartamento de B`)
    expect(await botStatus(B.tenantId, propB)).toBe('active')
    expect(await botSearch(B.tenantId)).toContain(propB)

    const again = await B.client.patch<PropertyDetail>(`/v1/properties/${propB}`, {
      images: [photo.url, SEED],
    })
    expect(again.body.data.moderation?.status).toBe('blocked')
    expect(await portalTitles()).not.toContain(`${MARK} Apartamento de B`)

    // Reemplazarla por otra foto (ya procesada sin problema) → publicada.
    const other = await upload(B.client, png, 'sala.png', 'image/png')
    await t.su`update public.property_media set status = 'ready', moderation_status = 'approved'
      where id = ${other.id}`
    const replaced = await B.client.patch<PropertyDetail>(`/v1/properties/${propB}`, {
      images: [other.url, SEED],
    })
    expect(replaced.body.data.moderation?.status).toBe('approved')
    expect(await portalTitles()).toContain(`${MARK} Apartamento de B`)
  })

  it('una copia o una propiedad nueva con esa foto tampoco se publica', async () => {
    const created = await createProp(B.client, 'Otra con la foto', { images: [photo.url] })
    expect(created.body.data.moderation?.status).toBe('blocked')
    expect(created.body.data.moderation?.blockedMedia.map((m) => m.id)).toEqual([photo.id])
    expect(await portalTitles()).not.toContain(`${MARK} Otra con la foto`)
  })

  it('nadie lo fuerza a mano: app_user no la publica ni quita el bloqueo de la foto', async () => {
    const [p] = await t.su<{ id: string }[]>`
      select id from public.properties where title = ${`${MARK} Otra con la foto`}`
    const app = createSqlClient(urls().app, { max: 1 })
    try {
      await app.begin(async (sql) => {
        await sql`select set_config('app.tenant_id', ${B.tenantId}, true),
          set_config('app.user_id', ${B.userId}, true), set_config('app.role', 'admin', true)`
        await sql`update public.property_media set blocks_publication = false,
          moderation_status = 'approved' where id = ${photo.id}`
        await sql`update public.properties set moderation_status = 'approved',
          title = title where id = ${p?.id ?? ''}`
      })
    } finally {
      await app.end({ timeout: 5 })
    }
    expect(await moderationOf(p?.id ?? '')).toBe('blocked')
    const [m] = await t.su<{ blocks_publication: boolean }[]>`
      select blocks_publication from public.property_media where id = ${photo.id}`
    expect(m?.blocks_publication).toBe(true)
  })

  it('oculta a mano + foto adulta: al volver a mostrarla sigue sin publicar hasta quitar la foto', async () => {
    const [p] = await t.su<{ id: string }[]>`
      select id from public.properties where title = ${`${MARK} Otra con la foto`}`
    const id = p?.id ?? ''
    const hide = await platform.post(`/platform/moderation/properties/${id}/decision`, {
      decision: 'hide',
      reason: 'Fotos que no corresponden al inmueble',
    })
    expect(hide.status).toBe(200)
    expect(await moderationOf(id)).toBe('hidden')
    const unhide = await platform.post(`/platform/moderation/properties/${id}/decision`, {
      decision: 'unhide',
    })
    expect(unhide.status).toBe(200)
    expect(await moderationOf(id)).toBe('blocked')
  })

  it('la plataforma vuelve a mostrar la foto (fue un error) → sus propiedades se publican solas', async () => {
    const res = await platform.post<ModerationMediaItem>(
      `/platform/moderation/media/${photo.id}/decision`,
      { decision: 'unhide' },
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ status: 'approved', blocksPublication: false })
    expect(await moderationOf(propB)).toBe('approved')
    const [p] = await t.su<{ moderation_status: string }[]>`
      select moderation_status from public.properties where title = ${`${MARK} Otra con la foto`}`
    expect(p?.moderation_status).toBe('approved')
  })

  it('confianza media → publicada con alerta (no bloquea)', async () => {
    const doubt = await upload(B.client, png, 'duda.png', 'image/png')
    const created = await createProp(B.client, 'Con foto dudosa', { images: [SEED, doubt.url] })
    await classifyAs(doubt.id, B.tenantId, 'medium')
    expect(await moderationOf(created.body.data.id)).toBe('approved')
    expect(await portalTitles()).toContain(`${MARK} Con foto dudosa`)
    const detail = await B.client.get<PropertyDetail>(`/v1/properties/${created.body.data.id}`)
    expect(detail.body.data.media.find((m) => m.id === doubt.id)?.moderation).toMatchObject({
      status: 'approved',
      blocksPublication: false,
    })
    const [m] = await t.su<{ alert_status: string | null }[]>`
      select alert_status from public.property_media where id = ${doubt.id}`
    expect(m?.alert_status).toBe('open')
  })

  it('servicio media real (ffmpeg): un video adulto de alta confianza deja la propiedad sin publicar', async () => {
    const clip = await upload(B.client, video, 'recorrido.mp4', 'video/mp4')
    const created = await createProp(B.client, 'Con video', { videos: [clip.url] })
    expect(created.body.data.moderation?.status).toBe('approved')
    scores.push(0.1, 0.92, 0.2)
    const deps: WorkerDeps = {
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
    }
    expect(await processMediaJob(deps, { mediaId: clip.id, tenantId: B.tenantId })).toBe('ready')
    expect(await moderationOf(created.body.data.id)).toBe('blocked')
    expect(await portalTitles()).not.toContain(`${MARK} Con video`)
    const detail = await B.client.get<PropertyDetail>(`/v1/properties/${created.body.data.id}`)
    expect(detail.body.data.moderation?.blockedMedia).toEqual([
      expect.objectContaining({ id: clip.id, kind: 'video' }),
    ])
    expect(detail.body.data.media[0]?.moderation?.reason).toMatch(
      /El video parece contenido para adultos.*Quítalo o reemplázalo y se publicará sola/,
    )
    const removed = await B.client.patch<PropertyDetail>(`/v1/properties/${created.body.data.id}`, {
      videos: [],
    })
    expect(removed.body.data.moderation?.status).toBe('approved')
    expect(await portalTitles()).toContain(`${MARK} Con video`)
  })
})
