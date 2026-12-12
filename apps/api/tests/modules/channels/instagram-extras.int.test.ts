import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ig } from '../../../src/integrations/meta-messaging/fixtures'
import { instagramJpegKey } from '../../../src/integrations/meta-messaging/jpeg'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  fakeAi,
  fakeFetch,
  jsonResponse,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { signMetaBody } from '../../../src/integrations/whatsapp'
import { refreshInstagramTokens } from '../../../src/modules/channels/instagram-token'
import { channelAad } from '../../../src/modules/whatsapp/channels'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Instagram recibe las fotos WebP del catálogo como JPEG (generadas al vuelo
 * y en caché) y el token de 60 días se renueva solo; si falla, se avisa a los administradores.
 */

const IG_A = '17841400000000001' // = fixtures IG_ACCOUNT
const TOKEN_A = `IGAA${'a'.repeat(60)}`
const TOKEN_NEW = `IGAA${'n'.repeat(60)}`
const IG_SECRET = 'ig-app-secret-123'
const PROP_ID = '0b8a8a4e-0000-4000-8000-0000000000c1'
const DAY = 86_400_000
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70])

const refresh = { mode: 'ok' as 'ok' | 'revoked' | 'down', calls: 0 }
const graph = fakeFetch(
  (r) => {
    if (!r.url.includes('/me?fields=')) return null
    return jsonResponse({ user_id: IG_A, username: 'inmo_a', name: 'Inmo A' })
  },
  (r) => (r.url.includes('/subscribed_apps') ? jsonResponse({ success: true }) : null),
  (r) =>
    r.url.includes('?fields=name,username')
      ? jsonResponse({ name: 'Laura Gómez', username: 'laura.g' })
      : null,
  (r) => {
    if (!r.url.startsWith('https://graph.instagram.com/refresh_access_token')) return null
    refresh.calls++
    if (refresh.mode === 'revoked') {
      return jsonResponse(
        { error: { code: 190, message: `Error validating access token ${TOKEN_A}` } },
        400,
      )
    }
    if (refresh.mode === 'down') return jsonResponse({ error: { code: 2, message: 'x' } }, 500)
    return jsonResponse({ access_token: TOKEN_NEW, token_type: 'bearer', expires_in: 5_184_000 })
  },
  (r) => {
    if (!r.url.endsWith('/messages')) return null
    const url =
      (r.json as { message?: { attachment?: { payload?: { url?: string } } } }).message?.attachment
        ?.payload?.url ?? ''
    // Instagram de verdad rechaza WebP: el doble también.
    if (url.endsWith('.webp')) return jsonResponse({ error: { code: 100, message: 'bad' } }, 400)
    return jsonResponse({ recipient_id: 'x', message_id: `m_${Date.now()}` })
  },
)

const clock = testClock()
let aiReply: (() => Record<string, unknown>) | null = null
const ai = fakeAi(() => aiReply?.() ?? {})
const conversions: number[] = []
ai.ai.toJpeg = async (image) => {
  conversions.push(image.byteLength)
  return JPEG
}

let t: TestApp
let A: { client: Client; tenantId: string; channel: string }
let webpKey: string
let mids = 0

const sends = () =>
  graph.calls.filter(
    (c) => c.url.endsWith('/messages') && !(c.json as { sender_action?: string }).sender_action,
  )
const attachments = () =>
  sends()
    .map((c) => (c.json as { message?: { attachment?: { payload: { url: string } } } }).message)
    .filter((m) => m?.attachment)
    .map((m) => m?.attachment?.payload.url ?? '')

async function dm(text: string) {
  const raw = JSON.stringify(ig.text(text, `mid-extra-${++mids}-${Date.now()}`))
  await t.app.request(`/webhooks/instagram/${A.channel}`, {
    method: 'POST',
    body: raw,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': signMetaBody(raw, IG_SECRET),
    },
  })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const channelRow = async () => {
  const [row] = await t.admin<
    {
      status: string
      last_error: string | null
      token_expires_at: Date | null
      token_refreshed_at: Date | null
      token_refresh_error: string | null
      token_alerted_at: Date | null
      credentials_encrypted: string
    }[]
  >`select status, last_error, token_expires_at, token_refreshed_at, token_refresh_error, token_alerted_at,
      credentials_encrypted from public.whatsapp_channels where id = ${A.channel}`
  return row
}
const storedToken = async () => {
  const row = await channelRow()
  return t.deps.cipher.decryptJson<{ accessToken: string }>(
    row?.credentials_encrypted ?? '',
    channelAad(A.tenantId, A.channel),
  ).accessToken
}

beforeAll(async () => {
  t = await buildTestApp({
    fetch: graph.fetch,
    realProviders: true,
    ai,
    clock,
    env: { INSTAGRAM_APP_SECRET: IG_SECRET },
  })
  const a = await registerTenant(t.app)
  A = { client: a.client, tenantId: a.tenantId, channel: '' }
  const created = await A.client.post<{ id: string }>('/v1/channels', { provider: 'instagram' })
  A.channel = created.body.data.id
  const res = await A.client.post(`/v1/channels/${A.channel}/connect`, {
    provider: 'instagram',
    accessToken: TOKEN_A,
  })
  expect(res.status).toBe(200)
  // Foto WebP procesada de una propiedad del tenant (lo que guarda el servicio `media`).
  const mediaId = '0b8a8a4e-0000-4000-8000-0000000000c2'
  webpKey = `${A.tenantId}/properties/${mediaId}/image-1280.webp`
  await t.deps.storage.put(webpKey, new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]), 'image/webp')
  await t.admin`insert into public.properties (id, tenant_id, title, property_type, operation_type, price, city, state, zone, images)
    values (${PROP_ID}, ${A.tenantId}, 'Apto Laureles 3 alcobas', 'apartment', 'rent', 2500000, 'Medellín', 'Antioquia', 'Laureles',
      ${[`/media/${webpKey}`]})`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  graph.calls.splice(0)
  refresh.mode = 'ok'
  refresh.calls = 0
  t.outbox.splice(0)
})

describe('Fotos JPEG para Instagram', () => {
  it('la WebP del catálogo sale como adjunto JPEG (no como enlace) y queda en caché', async () => {
    aiReply = () => ({
      reply_text: '🏠 *Apto Laureles 3 alcobas*\n💰 $2.500.000 COP',
      media: [
        {
          property_id: PROP_ID,
          urls: [`http://localhost:5180/api/media/${webpKey}`],
          type: 'image',
        },
      ],
    })
    await dm('¿Tienen fotos del de Laureles?')
    const cacheKey = instagramJpegKey(webpKey) ?? ''
    expect(cacheKey).toBe(webpKey.replace('image-1280.webp', 'instagram/image-1280.jpg'))
    expect(attachments()).toEqual([`http://localhost:5180/api/media/${cacheKey}`])
    // Sin enlace de contingencia: la foto llegó como adjunto.
    const texts = sends().map(
      (c) => (c.json as { message?: { text?: string } }).message?.text ?? '',
    )
    expect(texts.some((x) => x.includes('Mira las fotos aquí'))).toBe(false)
    expect((await t.deps.storage.stat(cacheKey))?.contentType).toBe('image/jpeg')
    expect(conversions).toHaveLength(1)

    // Segunda vez (otro cliente / otro turno): usa la caché, no vuelve a convertir.
    await t.admin`update public.conversation_context set media_sent = '{}'::jsonb where tenant_id = ${A.tenantId}`
    graph.calls.splice(0)
    await dm('¿Me las mandas otra vez?')
    expect(attachments()).toEqual([`http://localhost:5180/api/media/${cacheKey}`])
    expect(conversions).toHaveLength(1)
  })

  it('si la conversión falla, se manda el enlace a la ficha como antes (nunca silencio)', async () => {
    const otherKey = webpKey.replace('image-1280', 'image-640')
    await t.deps.storage.put(otherKey, new Uint8Array([1, 2, 3]), 'image/webp')
    const original = ai.ai.toJpeg
    ai.ai.toJpeg = async () => {
      throw new Error('servicio de IA caído')
    }
    // la API manda la foto de la PROPIEDAD (no la URL que pida la IA): esta, sin caché.
    await t.admin`update public.properties set images = ${[`/media/${otherKey}`]} where id = ${PROP_ID}`
    try {
      await t.admin`update public.conversation_context set media_sent = '{}'::jsonb where tenant_id = ${A.tenantId}`
      aiReply = () => ({
        reply_text: '🏠 *Apto Laureles 3 alcobas*',
        media: [{ property_id: PROP_ID, urls: [`/media/${otherKey}`], type: 'image' }],
      })
      await dm('¿y otra foto?')
      expect(attachments()).toEqual([])
      const texts = sends().map(
        (c) => (c.json as { message?: { text?: string } }).message?.text ?? '',
      )
      expect(texts.some((x) => x.includes(`/propiedades/${PROP_ID}`))).toBe(true)
    } finally {
      ai.ai.toJpeg = original
      await t.admin`update public.properties set images = ${[`/media/${webpKey}`]} where id = ${PROP_ID}`
    }
  })
})

describe('Renovación automática del token de Instagram', () => {
  it('no se renueva un token con menos de 24 h; luego sí, y el canal usa el token nuevo', async () => {
    const now = new Date()
    expect(await refreshInstagramTokens(t.deps, { now })).toMatchObject({ checked: 0 })
    expect(refresh.calls).toBe(0)

    const later = new Date(now.getTime() + 2 * DAY)
    const r = await refreshInstagramTokens(t.deps, { now: later })
    expect(r).toMatchObject({ checked: 1, refreshed: 1, failed: 0 })
    const call = graph.calls.find((c) => c.url.includes('refresh_access_token'))
    expect(call?.url).toContain('grant_type=ig_refresh_token')
    expect(await storedToken()).toBe(TOKEN_NEW)
    const row = await channelRow()
    expect(row?.token_refreshed_at?.getTime()).toBe(later.getTime())
    expect(row?.token_expires_at?.getTime()).toBe(later.getTime() + 5_184_000_000)
    expect(row?.token_refresh_error).toBeNull()
    // El panel ve el estado (sin el token).
    const list = await A.client.get<{ items: { id: string; token: unknown }[] }>('/v1/channels')
    expect(list.body.data.items.find((c) => c.id === A.channel)?.token).toEqual({
      expiresAt: row?.token_expires_at?.toISOString(),
      refreshedAt: later.toISOString(),
      refreshError: null,
    })
    expect(JSON.stringify(list.body)).not.toContain(TOKEN_NEW)

    // Al día siguiente no toca (se renueva cada 7 días o si vence en ≤ 15).
    await refreshInstagramTokens(t.deps, { now: new Date(later.getTime() + DAY) })
    expect(refresh.calls).toBe(1)
    await refreshInstagramTokens(t.deps, { now: new Date(later.getTime() + 8 * DAY) })
    expect(refresh.calls).toBe(2)
  })

  it('fallo temporal: error guardado y UN aviso por correo al admin cada 24 h; el canal sigue activo', async () => {
    refresh.mode = 'down'
    const base = new Date(Date.now() + 30 * DAY)
    const r = await refreshInstagramTokens(t.deps, { now: base })
    expect(r).toMatchObject({ failed: 1, alerted: 1 })
    expect(t.outbox).toHaveLength(1)
    expect(t.outbox[0]?.subject).toContain('no pudimos renovar el acceso de Instagram')
    let row = await channelRow()
    expect(row?.status).toBe('connected')
    expect(row?.token_refresh_error).toContain('HTTP 500')
    // Mismo día: reintenta pero no vuelve a avisar.
    await refreshInstagramTokens(t.deps, { now: new Date(base.getTime() + 3600_000) })
    expect(t.outbox).toHaveLength(1)
    // Recuperado: limpia el error y el aviso.
    refresh.mode = 'ok'
    await refreshInstagramTokens(t.deps, { now: new Date(base.getTime() + 2 * 3600_000) })
    row = await channelRow()
    expect(row?.token_refresh_error).toBeNull()
    expect(row?.token_alerted_at).toBeNull()
  })

  it('token revocado (190): canal en error con el motivo, aviso al admin y el token nunca en el registro', async () => {
    refresh.mode = 'revoked'
    const r = await refreshInstagramTokens(t.deps, { now: new Date(Date.now() + 60 * DAY) })
    expect(r).toMatchObject({ failed: 1, alerted: 1 })
    const row = await channelRow()
    expect(row?.status).toBe('error')
    expect(row?.last_error).toContain('reconecta el canal')
    expect(row?.token_refresh_error).toBe('El token de Instagram venció o fue revocado')
    expect(JSON.stringify(row)).not.toContain(TOKEN_A)
    expect(t.outbox[0]?.text).toContain('Reconectar')
  })
})
