import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ContactProfile, InboxItem } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  IGSID,
  ig,
  messenger,
  OUR_APP_ID,
  PAGE_ID,
  PSID,
} from '../../../src/integrations/meta-messaging/fixtures'
import { JOB_NAMES, MEDIA_JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  fakeFetch,
  jsonResponse,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { signMetaBody } from '../../../src/integrations/whatsapp'
import { refreshContactAvatar, requestContactAvatar } from '../../../src/modules/inbox/avatar'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import {
  avatarRow,
  getFile,
  JPEG_A,
  JPEG_B,
  jpegResponse,
  runMediaAvatars,
} from './avatar.test-helper'

/*
 * Foto de perfil de Instagram y Messenger por la MISMA vía de la Graph API da
 * `profile_pic` (Instagram User Profile API; Messenger `/{psid}?fields=profile_pic`), la API la
 * descarga de la CDN de Meta (dominios acotados, redirecciones comprobadas), el servicio `media`
 * la convierte y la bandeja la sirve con la misma paridad de permisos (solo lectura → 404).
 * Sin permiso, sin consentimiento o sin canal: iniciales, sin error y sin reintentos seguidos.
 */

const IG_ACCOUNT = '17841400000000001'
const TOKEN_IG = `IGAA${'t'.repeat(60)}`
const PAGE_TOKEN = `EAAB${'p'.repeat(60)}`
const IG_SECRET = 'ig-app-secret-139'
const META_SECRET = 'meta-app-secret-139'
const IG_PIC = 'https://scontent-bog2-1.cdninstagram.com/v/t51.2885-19/p.jpg?oe=6750AAAA'
const MS_PIC = `https://platform-lookaside.fbsbx.com/platform/profilepic/?psid=${PSID}&ext=1&hash=x`
const MS_CDN = 'https://scontent.xx.fbcdn.net/v/t1.30497-1/m.jpg?oe=6750BBBB'
const EVIL = 'https://evil.example.com/robo.jpg'

type Mode = 'pic' | 'nopic' | 'denied' | 'empty' | 'down' | 'evil'
const profile = { ig: 'pic' as Mode, ms: 'pic' as Mode }
const profileResponse = (mode: Mode, withPic: Record<string, unknown>, url: string) => {
  if (mode === 'denied') {
    return jsonResponse(
      { error: { code: 230, message: 'User consent is required to access user profile' } },
      400,
    )
  }
  if (mode === 'down') return jsonResponse({ error: { code: 2, message: 'caído' } }, 503)
  if (mode === 'empty') return jsonResponse({})
  if (mode === 'nopic') return jsonResponse(withPic)
  return jsonResponse({ ...withPic, profile_pic: mode === 'evil' ? EVIL : url })
}

const graph = fakeFetch(
  (r) =>
    r.url.includes('/me?fields=')
      ? jsonResponse({ user_id: IG_ACCOUNT, username: 'inmo_fotos', name: 'Inmo Fotos' })
      : null,
  (r) =>
    r.url.includes(`/${PAGE_ID}?fields=id,name`)
      ? jsonResponse({ id: PAGE_ID, name: 'Página Fotos' })
      : null,
  (r) => (r.url.includes('/subscribed_apps') ? jsonResponse({ success: true }) : null),
  (r) =>
    r.url.includes(`/${IGSID}?fields=name,username,profile_pic`)
      ? profileResponse(profile.ig, { name: 'Laura Gómez', username: 'laura.g' }, IG_PIC)
      : null,
  (r) =>
    r.url.includes(`/${IGSID}?fields=name,username`)
      ? jsonResponse({ name: 'Laura Gómez', username: 'laura.g' })
      : null,
  (r) =>
    r.url.includes(`/${PSID}?fields=first_name,last_name,profile_pic`)
      ? profileResponse(profile.ms, { first_name: 'Pedro', last_name: 'Páez' }, MS_PIC)
      : null,
  (r) =>
    r.url.includes(`/${PSID}?fields=first_name,last_name`)
      ? jsonResponse({ first_name: 'Pedro', last_name: 'Páez' })
      : null,
  (r) => (r.url === IG_PIC ? jpegResponse(JPEG_A) : null),
  // Messenger: el enlace de la página redirige a la CDN (cada salto se comprueba).
  (r) =>
    r.url === MS_PIC ? new Response(null, { status: 302, headers: { location: MS_CDN } }) : null,
  (r) => (r.url === MS_CDN ? jpegResponse(JPEG_B) : null),
  (r) => (r.url === EVIL ? jpegResponse(JPEG_A) : null),
  (r) =>
    r.url.endsWith('/messages') ? jsonResponse({ recipient_id: 'x', message_id: 'm_1' }) : null,
)

let t: TestApp
let A: { client: Client; tenantId: string; igChannel: string; pageChannel: string }
let reader: { client: Client; id: string }
let work = ''
let mids = 0

async function webhook(kind: 'instagram' | 'messenger', channel: string, body: unknown) {
  const raw = JSON.stringify(body)
  const secret = kind === 'instagram' ? IG_SECRET : META_SECRET
  const res = await t.app.request(`/webhooks/${kind}/${channel}`, {
    method: 'POST',
    body: raw,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': signMetaBody(raw, secret),
    },
  })
  expect(res.status).toBe(200)
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

/** Lead y conversación del remitente (`channel_user_id` = IGSID / PSID). */
async function contactOf(channel: 'instagram' | 'messenger', userId: string) {
  const [row] = await t.admin<{ leadId: string; convId: string }[]>`
    select l.id as "leadId", c.id as "convId" from public.leads l
      join public.conversations c on c.lead_id = l.id
     where l.tenant_id = ${A.tenantId} and l.channel = ${channel} and l.channel_user_id = ${userId}
     order by c.created_at desc limit 1`
  if (!row) throw new Error(`sin lead de ${channel}`)
  return row
}

const avatarJobs = () => t.queue.pending.filter((j) => j.name === JOB_NAMES.contactAvatar)
const mediaJobs = () => t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.avatar)
const itemOf = async (c: Client, convId: string) =>
  (await c.get<InboxItem>(`/v1/inbox/${convId}`)).body.data

beforeAll(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'avatar-meta-'))
  t = await buildTestApp({
    fetch: graph.fetch,
    realProviders: true,
    clock: testClock(),
    env: {
      INSTAGRAM_APP_SECRET: IG_SECRET,
      META_APP_SECRET: META_SECRET,
      META_APP_ID: OUR_APP_ID,
      META_WEBHOOK_VERIFY_TOKEN: 'verify-token-139',
    },
  })
  const a = await registerTenant(t.app, 'Fotos Meta')
  A = { client: a.client, tenantId: a.tenantId, igChannel: '', pageChannel: '' }
  reader = await addMember(t as unknown as IntApp, A.client, 'read_only', 'Rita Lectura')
  const igc = await A.client.post<{ id: string }>('/v1/channels', { provider: 'instagram' })
  A.igChannel = igc.body.data.id
  const igConn = await A.client.post(`/v1/channels/${A.igChannel}/connect`, {
    provider: 'instagram',
    accessToken: TOKEN_IG,
  })
  expect(igConn.status).toBe(200)
  const pc = await A.client.post<{ id: string }>('/v1/channels', { provider: 'messenger' })
  A.pageChannel = pc.body.data.id
  const pageConn = await A.client.post(`/v1/channels/${A.pageChannel}/connect`, {
    provider: 'messenger',
    pageId: PAGE_ID,
    accessToken: PAGE_TOKEN,
    verifyToken: 'page-verify-token-139',
  })
  expect(pageConn.status).toBe(200)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await rm(work, { recursive: true, force: true })
})

beforeEach(() => {
  t.queue.clear()
  profile.ig = 'pic'
  profile.ms = 'pic'
})

describe('Instagram', () => {
  it('el primer mensaje pide la foto; se descarga de la CDN, se convierte y se sirve', async () => {
    await webhook('instagram', A.igChannel, ig.text('Hola, busco apto', `mid-${++mids}`))
    const c = await contactOf('instagram', IGSID)
    expect(avatarJobs()).toHaveLength(1)
    await t.queue.runAll((n) => n === JOB_NAMES.contactAvatar)
    expect(graph.calls.some((r) => r.url.includes('fields=name,username,profile_pic'))).toBe(true)
    expect(await runMediaAvatars(t, work)).toEqual(['ready'])

    const item = await itemOf(A.client, c.convId)
    expect(item.lead.avatarUrl).toMatch(/\/avatar\?v=[0-9a-f]{12}$/)
    expect((await getFile(t, A.client, item.lead.avatarUrl ?? '')).status).toBe(200)
    const prof = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(prof.body.data.picture).toMatch(/avatar\?size=full&v=/)
    // Refresco cada 3 días: el perfil y los mensajes siguientes no la vuelven a pedir antes.
    expect(await requestContactAvatar(t.deps, A.tenantId, c.leadId)).toBe(false)
  })

  it('sin permiso o sin consentimiento: iniciales, sin error, y no se reintenta en cada mensaje', async () => {
    const c = await contactOf('instagram', IGSID)
    profile.ig = 'denied'
    t.clock.advance(4 * 24 * 3600_000)
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'unsupported',
    )
    expect(mediaJobs()).toHaveLength(0)
    // Lo guardado antes no se borra por un permiso retirado.
    expect((await avatarRow(t, c.leadId))?.status).toBe('ready')
    expect(await requestContactAvatar(t.deps, A.tenantId, c.leadId)).toBe(false)
  })

  it('sin foto: se borra la guardada y vuelven las iniciales; Graph caído: no se borra', async () => {
    const c = await contactOf('instagram', IGSID)
    profile.ig = 'down'
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'skipped',
    )
    expect((await avatarRow(t, c.leadId))?.status).toBe('ready')
    profile.ig = 'nopic'
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'removed',
    )
    expect((await itemOf(A.client, c.convId)).lead.avatarUrl).toBeNull()
  })

  it('una URL fuera de las CDN permitidas no se descarga', async () => {
    const c = await contactOf('instagram', IGSID)
    profile.ig = 'evil'
    graph.calls.splice(0)
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'skipped',
    )
    expect(graph.calls.some((r) => r.url === EVIL)).toBe(false)
    expect(mediaJobs()).toHaveLength(0)
  })

  it('canal desconectado (sin token): iniciales sin error', async () => {
    const c = await contactOf('instagram', IGSID)
    await t.admin`update public.whatsapp_channels set status = 'disconnected' where id = ${A.igChannel}`
    try {
      expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
        'unsupported',
      )
    } finally {
      await t.admin`update public.whatsapp_channels set status = 'connected' where id = ${A.igChannel}`
    }
  })
})

describe('Messenger', () => {
  it('foto por el PSID siguiendo la redirección a la CDN; paridad de permisos', async () => {
    await webhook('messenger', A.pageChannel, messenger.text('Hola', `mid.avatar.${++mids}`))
    const c = await contactOf('messenger', PSID)
    await t.queue.runAll((n) => n === JOB_NAMES.contactAvatar)
    expect(graph.calls.some((r) => r.url === MS_CDN)).toBe(true)
    expect(await runMediaAvatars(t, work)).toEqual(['ready'])
    const url = (await itemOf(A.client, c.convId)).lead.avatarUrl ?? ''
    expect(url).not.toBe('')
    expect((await getFile(t, A.client, url)).status).toBe(200)

    // Solo lectura: ni la URL ni el archivo (el mismo 404 que uno inexistente).
    expect((await itemOf(reader.client, c.convId)).lead.avatarUrl).toBeNull()
    const prof = await reader.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(prof.body.data).toMatchObject({ picture: null, avatarUrl: null })
    const asReader = await getFile(t, reader.client, url)
    const missing = await getFile(
      t,
      A.client,
      '/v1/inbox/00000000-0000-4000-8000-000000000000/avatar',
    )
    expect([asReader.status, missing.status]).toEqual([404, 404])
    expect(await asReader.json()).toEqual(await missing.json())
  })

  it('sin la función de perfil (Meta responde un objeto vacío): iniciales, sin error', async () => {
    const c = await contactOf('messenger', PSID)
    profile.ms = 'empty'
    t.clock.advance(4 * 24 * 3600_000)
    expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
      'unsupported',
    )
    expect(mediaJobs()).toHaveLength(0)
    expect((await avatarRow(t, c.leadId))?.checked_at).not.toBeNull()
  })
})
