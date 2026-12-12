import { messageMediaSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { purgeExpiredAudio } from '../../../src/modules/messaging/audio-retention'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * retención del archivo de audio: a los 90 días se borra el archivo (original y versiones),
 * la transcripción se conserva y el mensaje queda marcado `expired`. Fotos y documentos, aunque
 * sean viejos, no se tocan; los audios recientes tampoco.
 */

let t: TestApp
let A: string
let conversationId: string

const baseMedia = (url: string, extra: Record<string, unknown> = {}) => ({
  url,
  mime: 'audio/ogg',
  size: 10,
  name: null,
  width: null,
  height: null,
  durationMs: 4000,
  previewUrl: null,
  thumbUrl: null,
  posterUrl: null,
  playUrl: null,
  waveform: [10, 20],
  animated: false,
  voice: true,
  caption: null,
  transcript: 'Quiero ver el apartamento mañana',
  status: 'ready',
  ...extra,
})

async function put(key: string, mime = 'audio/ogg') {
  const stored = await t.deps.storage.put(key, new Uint8Array([1, 2, 3]), mime)
  return stored.url
}

async function insert(opts: {
  kind: 'audio' | 'voice' | 'image' | 'document'
  daysAgo: number
  url: string
  media: Record<string, unknown>
}) {
  const [row] = await t.admin<{ id: string }[]>`
    insert into public.messages (tenant_id, conversation_id, role, content, kind, media_type, media_url, media, created_at)
    values (${A}, ${conversationId}, 'user', '', ${opts.kind}, ${opts.kind === 'voice' ? 'audio' : opts.kind},
            ${opts.url}, ${t.admin.json(opts.media as never)}, now() - make_interval(days => ${opts.daysAgo}))
    returning id`
  return row?.id ?? ''
}

async function messageOf(id: string) {
  const [row] = await t.admin<{ media_url: string | null; media: unknown }[]>`
    select media_url, media from public.messages where id = ${id}`
  return row
}

const exists = async (url: string) => {
  const key = t.deps.storage.keyFromUrl(url)
  return key ? (await t.deps.storage.stat(key)) !== null : false
}

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, '3105550001', 'Cliente') returning id`
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A}, ${lead?.id ?? ''}) returning id`
  conversationId = conv?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('retención del audio ', () => {
  it('borra el archivo y sus versiones a los 90 días y conserva la transcripción', async () => {
    const url = await put(`${A}/whatsapp/viejo.ogg`)
    const play = await put(`${A}/whatsapp/viejo-play.m4a`, 'audio/mp4')
    const id = await insert({
      kind: 'voice',
      daysAgo: 91,
      url,
      media: baseMedia(url, { playUrl: play }),
    })
    const res = await purgeExpiredAudio(t.deps)
    expect(res.expired).toBeGreaterThanOrEqual(1)
    expect(await exists(url)).toBe(false)
    expect(await exists(play)).toBe(false)
    const row = await messageOf(id)
    expect(row?.media_url).toBeNull()
    const media = messageMediaSchema.parse(row?.media)
    expect(media.expired).toBe(true)
    expect(media.url).toBe('')
    expect(media.playUrl).toBeNull()
    expect(media.transcript).toBe('Quiero ver el apartamento mañana')
    // Idempotente: una segunda pasada no vuelve a contarlo.
    const again = await purgeExpiredAudio(t.deps)
    expect(again.failed).toBe(0)
    expect((await messageOf(id))?.media_url).toBeNull()
  })

  it('no toca audios recientes, fotos ni documentos viejos', async () => {
    const recent = await put(`${A}/whatsapp/reciente.ogg`)
    const photo = await put(`${A}/whatsapp/foto-vieja.jpg`, 'image/jpeg')
    const doc = await put(`${A}/whatsapp/doc-viejo.pdf`, 'application/pdf')
    const idRecent = await insert({
      kind: 'audio',
      daysAgo: 89,
      url: recent,
      media: baseMedia(recent),
    })
    const idPhoto = await insert({
      kind: 'image',
      daysAgo: 400,
      url: photo,
      media: baseMedia(photo, { mime: 'image/jpeg', voice: false, transcript: null }),
    })
    const idDoc = await insert({
      kind: 'document',
      daysAgo: 400,
      url: doc,
      media: baseMedia(doc, { mime: 'application/pdf', voice: false, transcript: null }),
    })
    await purgeExpiredAudio(t.deps)
    expect([await exists(recent), await exists(photo), await exists(doc)]).toEqual([
      true,
      true,
      true,
    ])
    for (const id of [idRecent, idPhoto, idDoc]) {
      const row = await messageOf(id)
      expect(row?.media_url).not.toBeNull()
      expect((row?.media as { expired?: boolean } | null)?.expired).toBeUndefined()
    }
  })

  it('no borra claves fuera de la carpeta privada del tenant', async () => {
    const foreign = await put('otro-tenant/whatsapp/ajeno.ogg')
    const id = await insert({
      kind: 'audio',
      daysAgo: 200,
      url: foreign,
      media: baseMedia(foreign),
    })
    await purgeExpiredAudio(t.deps)
    expect(await exists(foreign)).toBe(true)
    // El mensaje sí se marca vencido (no apunta a nada propio), pero el archivo ajeno sigue.
    expect((await messageOf(id))?.media_url).toBeNull()
  })

  it('AUDIO_RETENTION_DAYS=0 desactiva el borrado', async () => {
    const url = await put(`${A}/whatsapp/cero.ogg`)
    const id = await insert({ kind: 'audio', daysAgo: 999, url, media: baseMedia(url) })
    const res = await purgeExpiredAudio({
      ...t.deps,
      env: { ...t.deps.env, AUDIO_RETENTION_DAYS: 0 },
    })
    expect(res).toEqual({ expired: 0, files: 0, failed: 0 })
    expect(await exists(url)).toBe(true)
    expect((await messageOf(id))?.media_url).not.toBeNull()
  })

  it('si el almacenamiento falla, el mensaje no se marca y se reintenta', async () => {
    const url = await put(`${A}/whatsapp/falla.ogg`)
    const id = await insert({ kind: 'audio', daysAgo: 120, url, media: baseMedia(url) })
    const storage = {
      ...t.deps.storage,
      delete: async () => {
        throw new Error('almacenamiento caído')
      },
    }
    const res = await purgeExpiredAudio({ ...t.deps, storage })
    expect(res.failed).toBeGreaterThanOrEqual(1)
    expect((await messageOf(id))?.media_url).toBe(url)
    expect(await exists(url)).toBe(true)
    await purgeExpiredAudio(t.deps) // ya con el almacenamiento sano
    expect((await messageOf(id))?.media_url).toBeNull()
  })
})
