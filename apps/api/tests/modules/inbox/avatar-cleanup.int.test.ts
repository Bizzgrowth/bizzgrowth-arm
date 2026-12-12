import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { InboxItem } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { refreshContactAvatar } from '../../../src/modules/inbox/avatar'
import { avatarFolder } from '../../../src/modules/inbox/avatar-cleanup'
import { SWEEP_LIMITS, sweepOrphanAvatars } from '../../../src/modules/inbox/avatar-sweep'
import { cleanupTestData, registerTenant } from '../../support/int-app'
import {
  avatarRow,
  exists,
  getFile,
  JPEG_A,
  JPEG_B,
  jpegResponse,
  runMediaAvatars,
} from './avatar.test-helper'
import { seedConversation } from './inbox.test-helper'

/*
 * Los archivos de la foto de perfil no quedan huérfanos: borrar un lead (panel o
 * supresión) los borra por outbox DESPUÉS de confirmar; la unión conserva la foto del absorbido
 * si el que queda no tiene; el barrido diario borra solo carpetas `contact-avatars/<lead>/` cuyo
 * lead no existe (SQL directo, inmobiliaria borrada) y nunca nada fuera de esa carpeta.
 */

const URL_A = 'https://pps.whatsapp.net/v/t61.24694-24/a.jpg?oe=6750AAAA'
const URL_B = 'https://pps.whatsapp.net/v/t61.24694-24/b.jpg?oe=6750BBBB'
const provider = fakeProvider('evolution')
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let channelA = ''
let work = ''

beforeAll(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'avatar-cleanup-'))
  t = await buildTestApp({
    provider,
    fetch: async (input) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url === URL_A) return jpegResponse(JPEG_A)
      if (url === URL_B) return jpegResponse(JPEG_B)
      return new Response('no', { status: 404 })
    },
  })
  A = await registerTenant(t.app, 'Limpieza A')
  B = await registerTenant(t.app, 'Limpieza B')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await rm(work, { recursive: true, force: true })
})

beforeEach(() => {
  t.queue.clear()
})

/** Contacto con foto guardada y convertida. */
async function withPhoto(name: string, url = URL_A) {
  const c = await seedConversation(t, A.tenantId, { channelId: channelA, name })
  provider.state.pictureUrl = url
  expect(await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: c.leadId })).toBe(
    'stored',
  )
  expect(await runMediaAvatars(t, work)).toEqual(['ready'])
  const row = await avatarRow(t, c.leadId)
  expect(await exists(t, row?.thumb_key)).toBe(true)
  expect(await exists(t, row?.full_key)).toBe(true)
  return { ...c, row }
}

/** Corre el outbox como el despachador (con el reloj de pruebas por delante de los eventos). */
async function drainOutbox() {
  const ahead = new Date(Date.now() + 60_000)
  if (t.clock.now() < ahead) t.clock.set(ahead)
  await dispatchOutbox(t.deps, { limit: 200 })
}

const purgeEvents = async (leadId: string) =>
  t.admin<{ payload: { leadIds: string[]; keys: string[] } }[]>`
    select payload from public.outbox_events
    where tenant_id = ${A.tenantId} and type = 'contact_avatar.purge'
      and payload->'leadIds' ? ${leadId}`

describe('borrar un lead borra sus archivos', () => {
  it('desde el panel: el evento sale con la transacción y el outbox borra la carpeta', async () => {
    const c = await withPhoto('Borrar Panel')
    // Otra inmobiliaria no puede borrarlo (mismo 404) y no deja nada encolado.
    expect((await B.client.del(`/v1/leads/${c.leadId}`)).status).toBe(404)
    expect(await purgeEvents(c.leadId)).toHaveLength(0)

    expect((await A.client.del(`/v1/leads/${c.leadId}`)).status).toBe(200)
    const [ev] = await purgeEvents(c.leadId)
    expect(ev?.payload.keys.sort()).toEqual([c.row?.thumb_key, c.row?.full_key].sort())
    // Nada se borra dentro de la transacción: hasta que corre el outbox.
    expect(await exists(t, c.row?.thumb_key)).toBe(true)
    await drainOutbox()
    expect(await exists(t, c.row?.thumb_key)).toBe(false)
    expect(await exists(t, c.row?.full_key)).toBe(false)
    expect(await t.deps.storage.listFolders(`${A.tenantId}/contact-avatars`, 1000)).not.toContain(
      c.leadId,
    )
  })

  it('supresión por derechos de datos (Ley 1581): también la foto', async () => {
    const c = await withPhoto('Borrar Supresion')
    const res = await A.client.post(`/v1/leads/${c.leadId}/suppress`, { confirmation: 'SUPRIMIR' })
    expect(res.status).toBe(200)
    expect(await purgeEvents(c.leadId)).toHaveLength(1)
    await drainOutbox()
    expect(await exists(t, c.row?.thumb_key)).toBe(false)
    expect(await exists(t, c.row?.full_key)).toBe(false)
  })
})

describe('unión de leads', () => {
  it('el que queda sin foto hereda la del absorbido (sigue visible; el barrido no la toca)', async () => {
    const source = await withPhoto('Absorbido Con Foto')
    const target = await seedConversation(t, A.tenantId, { channelId: channelA, name: 'Queda' })
    const res = await A.client.post(`/v1/leads/${target.leadId}/merge`, {
      sourceLeadId: source.leadId,
      confirm: true,
    })
    expect(res.status).toBe(200)
    await drainOutbox()
    const row = await avatarRow(t, target.leadId)
    expect(row).toMatchObject({
      status: 'ready',
      thumb_key: source.row?.thumb_key,
      full_key: source.row?.full_key,
    })
    expect(await exists(t, row?.thumb_key)).toBe(true)
    // La conversación del que queda la muestra y la ruta la sirve.
    const item = await A.client.get<InboxItem>(`/v1/inbox/${target.convId}`)
    const url = item.body.data.lead.avatarUrl ?? ''
    expect(url).toMatch(/\/avatar\?v=/)
    expect((await getFile(t, A.client, url)).status).toBe(200)
    // El lead absorbido ya no existe, pero sus archivos están en uso: el barrido los respeta.
    await sweepOrphanAvatars(t.deps)
    expect(await exists(t, row?.thumb_key)).toBe(true)

    // Si después el que queda cambia de foto, la heredada se borra al quedar lista la nueva.
    provider.state.pictureUrl = URL_B
    t.clock.advance(4 * 24 * 3600_000)
    expect(
      await refreshContactAvatar(t.deps, { tenantId: A.tenantId, leadId: target.leadId }),
    ).toBe('stored')
    await runMediaAvatars(t, work)
    expect(await exists(t, source.row?.thumb_key)).toBe(false)
    await sweepOrphanAvatars(t.deps)
    expect(await t.deps.storage.listFolders(`${A.tenantId}/contact-avatars`, 1000)).not.toContain(
      source.leadId,
    )
  })

  it('si el que queda ya tiene foto, la del absorbido se borra', async () => {
    const target = await withPhoto('Queda Con Foto', URL_B)
    const source = await withPhoto('Absorbido Sobra', URL_A)
    const res = await A.client.post(`/v1/leads/${target.leadId}/merge`, {
      sourceLeadId: source.leadId,
      confirm: true,
    })
    expect(res.status).toBe(200)
    await drainOutbox()
    expect(await avatarRow(t, target.leadId)).toMatchObject({ thumb_key: target.row?.thumb_key })
    expect(await exists(t, target.row?.thumb_key)).toBe(true)
    expect(await exists(t, source.row?.thumb_key)).toBe(false)
    expect(await exists(t, source.row?.full_key)).toBe(false)
  })
})

describe('barrido periódico de seguridad', () => {
  it('borra solo carpetas de leads inexistentes y nunca fuera de contact-avatars/', async () => {
    const alive = await withPhoto('Sigue Vivo')
    const gone = await withPhoto('Borrado Por SQL')
    // Borrado por SQL directo (como en producción): la fila se va en cascada, los archivos no.
    await t.admin`delete from public.leads where id = ${gone.leadId}`
    expect(await exists(t, gone.row?.thumb_key)).toBe(true)

    const put = (key: string) => t.deps.storage.put(key, new Uint8Array([1, 2, 3]), 'image/webp')
    // Inmobiliaria borrada: su carpeta raíz quedó con fotos.
    const deadTenant = randomUUID()
    const deadLead = randomUUID()
    await put(`${avatarFolder(deadTenant, deadLead)}/x-thumb.webp`)
    // Fuera de la carpeta de fotos o con nombres que no son UUID: intocables.
    const other = `${A.tenantId}/whatsapp/${randomUUID()}/foto.jpg`
    const notUuid = `${A.tenantId}/contact-avatars/no-es-uuid/x.webp`
    const otherRoot = `seed/contact-avatars/${randomUUID()}/x.webp`
    for (const k of [other, notUuid, otherRoot]) await put(k)

    const res = await sweepOrphanAvatars(t.deps)
    expect(res.deleted).toBeGreaterThanOrEqual(2)
    expect(res.truncated).toBe(false)
    expect(await exists(t, gone.row?.thumb_key)).toBe(false)
    expect(await exists(t, `${avatarFolder(deadTenant, deadLead)}/x-thumb.webp`)).toBe(false)
    expect(await exists(t, alive.row?.thumb_key)).toBe(true)
    for (const k of [other, notUuid, otherRoot]) expect(await exists(t, k)).toBe(true)
    // Idempotente: la segunda pasada no encuentra nada.
    expect((await sweepOrphanAvatars(t.deps)).deleted).toBe(0)
  })

  it('respeta el tope de borrados por corrida (lo demás, en la siguiente)', async () => {
    const keys = [randomUUID(), randomUUID(), randomUUID()].map(
      (lead) => `${avatarFolder(A.tenantId, lead)}/x-full.webp`,
    )
    for (const k of keys) await t.deps.storage.put(k, new Uint8Array([1]), 'image/webp')
    const first = await sweepOrphanAvatars(t.deps, { ...SWEEP_LIMITS, maxDeletes: 1, batch: 2 })
    expect(first).toMatchObject({ deleted: 1, truncated: true })
    const left = await Promise.all(keys.map((k) => exists(t, k)))
    expect(left.filter(Boolean)).toHaveLength(2)
    await sweepOrphanAvatars(t.deps)
    expect((await Promise.all(keys.map((k) => exists(t, k)))).some(Boolean)).toBe(false)
  })
})
