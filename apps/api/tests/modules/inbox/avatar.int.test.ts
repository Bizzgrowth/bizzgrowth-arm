import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  type ContactProfile,
  contactProfileSchema,
  type InboxItem,
  type InboxPage,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES, MEDIA_JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
} from '../../../src/integrations/testing'
import { type AvatarConverter, processContactAvatarJob } from '../../../src/media-worker/avatar'
import type { WorkerDeps } from '../../../src/media-worker/processor'
import { refreshContactAvatar, requestContactAvatar } from '../../../src/modules/inbox/avatar'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { seedConversation } from './inbox.test-helper'

/*
 * Foto de perfil del contacto guardada en nuestro almacenamiento: consulta en segundo plano
 * (Evolution), huella para no reescribir, conversión en el servicio `media` (aquí con un
 * convertidor falso: no hay libvips), URL en la lista/detalle/perfil y la ruta que la sirve con
 * paridad de permisos (solo lectura, otra inmobiliaria, inexistente → el mismo 404), foto quitada
 * y vías que no dan foto.
 */

const JPEG_A = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 60 }, (_, i) => i)])
const JPEG_B = new Uint8Array([
  0xff,
  0xd8,
  0xff,
  0xe1,
  ...Array.from({ length: 60 }, (_, i) => 99 - i),
])
const URL_A = 'https://pps.whatsapp.net/v/t61.24694-24/a.jpg?ccb=11-4&oe=6750AAAA'
const URL_B = 'https://pps.whatsapp.net/v/t61.24694-24/b.jpg?ccb=11-4&oe=6750BBBB'
const pictures = new Map<string, Uint8Array>([
  [URL_A, JPEG_A],
  [URL_B, JPEG_B],
])
let downloads = 0

const provider = fakeProvider('evolution')
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let reader: { client: Client; id: string }
let agent: { client: Client; id: string }
let channelA = ''
let work = ''

/** Convertidor falso: escribe archivos distinguibles (sin libvips en la máquina de pruebas). */
const fakeConvert: AvatarConverter = {
  dimensions: async () => ({ width: 640, height: 640 }),
  async thumb(_input, dir) {
    const out = path.join(dir, 'thumb.webp')
    await writeFile(out, `RIFF-thumb-${Date.now()}`)
    return out
  },
  async full(_input, dir) {
    const out = path.join(dir, 'full.webp')
    await writeFile(out, `RIFF-full-${Date.now()}`)
    return out
  },
}

const workerDeps = (): WorkerDeps => ({
  env: {
    MEDIA_VIDEO_PRESET: 'ultrafast',
    MEDIA_VIDEO_CRF: 30,
    MEDIA_FFMPEG_THREADS: 0,
    MEDIA_TMP_DIR: work,
  },
  logger: t.deps.logger,
  storage: t.deps.storage,
  withSystem: (fn) => t.deps.data.withSystem(fn),
  hdrTonemap: false,
})

/** Ejecuta las conversiones encoladas como lo haría el servicio `media`. */
async function runMediaAvatars() {
  const jobs = t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.avatar)
  for (const j of jobs) t.queue.pending.splice(t.queue.pending.indexOf(j), 1)
  const out = []
  for (const j of jobs) {
    const d = j.data as { tenantId: string; leadId: string; hash: string }
    out.push(await processContactAvatarJob(workerDeps(), d, fakeConvert))
  }
  return out
}

beforeAll(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'avatar-test-'))
  t = await buildTestApp({
    provider,
    fetch: async (input) => {
      const url = String(input instanceof Request ? input.url : input)
      const body = pictures.get(url)
      downloads++
      return body
        ? new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } })
        : new Response('no', { status: 404 })
    },
  })
  A = await registerTenant(t.app, 'Fotos A')
  B = await registerTenant(t.app, 'Fotos B')
  const app = t as unknown as IntApp
  reader = await addMember(app, A.client, 'read_only', 'Rita Lectura')
  agent = await addMember(app, A.client, 'agent', 'Ana Asesora')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await rm(work, { recursive: true, force: true })
})

beforeEach(() => {
  t.queue.clear()
  provider.state.pictureUrl = null
})

const itemOf = async (c: Client, convId: string) => {
  const res = await c.get<InboxItem>(`/v1/inbox/${convId}`)
  expect(res.status).toBe(200)
  return res.body.data
}

/** GET binario con la cookie del cliente (el cliente de pruebas decodifica como texto). */
async function getFile(c: Client, url: string, headers: Record<string, string> = {}) {
  return t.app.request(url, { headers: { Cookie: c.cookie, ...headers } })
}

const avatarRow = async (leadId: string) => {
  const [row] = await t.admin<
    {
      status: string
      source_hash: string | null
      thumb_key: string | null
      full_key: string | null
      checked_at: Date | null
    }[]
  >`select status, source_hash, thumb_key, full_key, checked_at
    from public.contact_avatars where lead_id = ${leadId}`
  return row ?? null
}

describe('guardar, convertir y servir', () => {
  it('descarga la foto, la convierte y la sirve en la lista, el detalle y el perfil', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA, name: 'Paola Foto' })
    provider.state.pictureUrl = URL_A
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'stored',
    )
    expect((await avatarRow(c.leadId))?.status).toBe('processing')
    // Sin convertir todavía: la lista sigue con iniciales.
    expect((await itemOf(A.client, c.convId)).lead.avatarUrl).toBeNull()
    expect(await runMediaAvatars()).toEqual(['ready'])

    const item = await itemOf(A.client, c.convId)
    expect(item.lead.avatarUrl).toMatch(
      new RegExp(`^/v1/inbox/${c.convId}/avatar\\?v=[0-9a-f]{12}$`),
    )
    const page = await A.client.get<InboxPage>('/v1/inbox')
    expect(page.body.data.items.find((i) => i.conversationId === c.convId)?.lead.avatarUrl).toBe(
      item.lead.avatarUrl,
    )

    const thumb = await getFile(A.client, item.lead.avatarUrl ?? '')
    expect(thumb.status).toBe(200)
    expect(thumb.headers.get('content-type')).toBe('image/webp')
    expect(thumb.headers.get('cache-control')).toBe('private, max-age=86400')
    expect(await thumb.text()).toMatch(/^RIFF-thumb-/)
    const etag = thumb.headers.get('etag') ?? ''
    expect(
      (await getFile(A.client, item.lead.avatarUrl ?? '', { 'If-None-Match': etag })).status,
    ).toBe(304)
    const full = await getFile(A.client, `/v1/inbox/${c.convId}/avatar?size=full`)
    expect(await full.text()).toMatch(/^RIFF-full-/)

    // El perfil reutiliza la consulta: misma foto → la guardada (grande) y sin otra conversión.
    const profile = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    const p = contactProfileSchema.parse(profile.body.data)
    expect(p.picture).toMatch(new RegExp(`^/v1/inbox/${c.convId}/avatar\\?size=full&v=`))
    expect(p.avatarUrl).toBe(item.lead.avatarUrl)
    expect(t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.avatar)).toHaveLength(0)
  })

  it('la misma foto no se reescribe; una nueva reemplaza a la anterior al quedar lista', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.pictureUrl = URL_A
    await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })
    await runMediaAvatars()
    const first = await avatarRow(c.leadId)
    const firstUrl = (await itemOf(A.client, c.convId)).lead.avatarUrl
    t.clock.advance(60_000)
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'unchanged',
    )
    const again = await avatarRow(c.leadId)
    expect(again?.thumb_key).toBe(first?.thumb_key)
    expect(again?.checked_at?.getTime()).toBeGreaterThan(first?.checked_at?.getTime() ?? 0)
    expect(t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.avatar)).toHaveLength(0)

    provider.state.pictureUrl = URL_B
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'stored',
    )
    // Mientras se convierte, sigue la anterior.
    expect((await itemOf(A.client, c.convId)).lead.avatarUrl).toBe(firstUrl)
    await runMediaAvatars()
    const next = (await itemOf(A.client, c.convId)).lead.avatarUrl
    expect(next).not.toBe(firstUrl)
    expect(await t.deps.storage.stat(first?.thumb_key ?? '')).toBeNull()
    expect((await getFile(A.client, next ?? '')).status).toBe(200)
  })

  it('si el contacto quita su foto (o la hace privada) se borra y vuelven las iniciales', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.pictureUrl = URL_A
    await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })
    await runMediaAvatars()
    const stored = await avatarRow(c.leadId)
    provider.state.pictureUrl = null
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'removed',
    )
    expect(await avatarRow(c.leadId)).toMatchObject({ status: 'none', thumb_key: null })
    expect(await t.deps.storage.stat(stored?.thumb_key ?? '')).toBeNull()
    expect((await itemOf(A.client, c.convId)).lead.avatarUrl).toBeNull()
    expect((await getFile(A.client, `/v1/inbox/${c.convId}/avatar`)).status).toBe(404)
    const profile = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(profile.body.data).toMatchObject({ picture: null, avatarUrl: null })
  })

  it('el perfil abierto por primera vez muestra la foto en vivo y la deja guardándose', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.pictureUrl = URL_A
    const before = downloads
    const res = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(res.body.data.picture).toMatch(/^data:image\/jpeg;base64,/)
    expect(downloads - before).toBe(1)
    expect(t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.avatar)).toHaveLength(1)
    await runMediaAvatars()
    expect((await itemOf(A.client, c.convId)).lead.avatarUrl).not.toBeNull()
  })
})

describe('contacto solo con LID (WhatsApp ocultó el número)', () => {
  it('consulta y guarda la foto por el LID, en el refresco y al abrir el perfil', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA, name: 'Oculto LID' })
    const lid = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 15)
    await t.admin`update public.leads set phone = null, whatsapp_lid = ${lid} where id = ${c.leadId}`
    provider.state.pictureUrl = URL_A
    provider.state.profileLookups.splice(0)
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'stored',
    )
    expect(provider.state.profileLookups).toEqual([`+lid${lid}`])
    await runMediaAvatars()
    expect((await itemOf(A.client, c.convId)).lead.avatarUrl).not.toBeNull()

    const res = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(provider.state.profileLookups).toEqual([`+lid${lid}`, `+lid${lid}`])
    expect(res.body.data).toMatchObject({ source: 'evolution', hiddenNumber: true, phone: null })
    expect(res.body.data.picture).toMatch(/avatar\?size=full&v=/)
  })
})

describe('permisos (paridad con los datos de contacto)', () => {
  it('solo lectura no recibe la foto ni puede pedirla; otra inmobiliaria e inexistente → 404', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.pictureUrl = URL_A
    await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })
    await runMediaAvatars()
    const url = (await itemOf(A.client, c.convId)).lead.avatarUrl ?? ''
    expect(url).not.toBe('')

    expect((await itemOf(agent.client, c.convId)).lead.avatarUrl).toBe(url)
    expect((await getFile(agent.client, url)).status).toBe(200)

    expect((await itemOf(reader.client, c.convId)).lead.avatarUrl).toBeNull()
    const list = await reader.client.get<InboxPage>('/v1/inbox')
    expect(list.body.data.items.every((i) => i.lead.avatarUrl === null)).toBe(true)
    const profile = await reader.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(profile.body.data).toMatchObject({ picture: null, avatarUrl: null })

    const missing = await getFile(A.client, '/v1/inbox/00000000-0000-4000-8000-000000000000/avatar')
    const asReader = await getFile(reader.client, url)
    const otherTenant = await getFile(B.client, url)
    expect([missing.status, asReader.status, otherTenant.status]).toEqual([404, 404, 404])
    const bodies = await Promise.all([missing.json(), asReader.json(), otherTenant.json()])
    expect(bodies[1]).toEqual(bodies[0])
    expect(bodies[2]).toEqual(bodies[0])
    // Sin sesión: 401 genérico (no revela nada).
    expect((await t.app.request(url)).status).toBe(401)
  })

  it('los archivos no se sirven por /media (carpeta privada fuera de la lista blanca)', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.pictureUrl = URL_A
    await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })
    await runMediaAvatars()
    const row = await avatarRow(c.leadId)
    const res = await getFile(A.client, `/media/${row?.thumb_key}`)
    expect(res.status).toBe(404)
  })
})

describe('cuándo se consulta', () => {
  it('deduplica por contacto y refresca solo pasados 3 días', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    const jobs = () => t.queue.pending.filter((j) => j.name === JOB_NAMES.contactAvatar)
    expect(await requestContactAvatar(t.deps, A.tenantId, c.leadId)).toBe(true)
    expect(await requestContactAvatar(t.deps, A.tenantId, c.leadId)).toBe(false)
    expect(jobs()).toHaveLength(1)
    provider.state.pictureUrl = URL_A
    await t.queue.runAll((n) => n === JOB_NAMES.contactAvatar)
    await runMediaAvatars()
    t.clock.advance(60 * 60_000)
    expect(await requestContactAvatar(t.deps, A.tenantId, c.leadId)).toBe(false)
    t.clock.advance(3 * 24 * 3600_000)
    expect(await requestContactAvatar(t.deps, A.tenantId, c.leadId)).toBe(true)
  })

  it('vías sin foto (Meta Cloud API, Instagram): iniciales, sin errores ni conversiones', async () => {
    const meta = await registerTenant(t.app, 'Fotos Meta')
    const metaChannel = await connectDefaultChannel(t, meta.tenantId, 'meta')
    const m = await seedConversation(t, meta.tenantId, { channelId: metaChannel })
    provider.state.pictureUrl = URL_A
    expect(await refreshContactAvatar(t.deps, { tenantId: meta.tenantId, leadId: m.leadId })).toBe(
      'unsupported',
    )
    const ig = await seedConversation(t, A.tenantId, { channel: 'instagram' })
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: ig.leadId })).toBe(
      'unsupported',
    )
    expect(t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.avatar)).toHaveLength(0)
    expect((await avatarRow(m.leadId))?.checked_at).not.toBeNull()
    expect((await itemOf(meta.client, m.convId)).lead.avatarUrl).toBeNull()
  })

  it('proveedor caído: no borra la foto guardada y se reintenta en el próximo mensaje', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.pictureUrl = URL_A
    await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })
    await runMediaAvatars()
    provider.state.contactsDown = true
    t.clock.advance(4 * 24 * 3600_000)
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'skipped',
    )
    provider.state.contactsDown = false
    expect((await itemOf(A.client, c.convId)).lead.avatarUrl).not.toBeNull()
    expect(await requestContactAvatar(t.deps, A.tenantId, c.leadId)).toBe(true)
  })
})
