import { WHATSAPP_TEMPLATE_NAMES } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  fakeFetch,
  jsonResponse,
  type RecordedRequest,
  type TestApp,
} from '../../../src/integrations/testing'
import {
  createProviderFactory,
  signMetaBody,
  twilioSignature,
} from '../../../src/integrations/whatsapp'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

const API = 'http://localhost:5180/api'
const http = fakeFetch(
  (r) =>
    r.url.endsWith('/instance/create')
      ? jsonResponse({ qrcode: { base64: 'QRBASE64' } }, 201)
      : null,
  (r) =>
    r.url.includes('/instance/connectionState/')
      ? jsonResponse({ instance: { state: 'connecting' } })
      : null,
  (r) => (r.url.includes('/instance/connect/') ? jsonResponse({ base64: 'QR2' }) : null),
  (r) => (r.url.includes('/instance/logout/') ? jsonResponse({}) : null),
  (r) =>
    r.url.includes('graph.facebook.com') && r.url.includes('fields=')
      ? jsonResponse({ display_phone_number: '+57 300 1112233' })
      : null,
  (r) =>
    r.url.includes('graph.facebook.com') && r.url.endsWith('/subscribed_apps')
      ? jsonResponse({ success: true })
      : null,
  (r) =>
    r.url.includes('api.twilio.com') && r.url.endsWith('.json') && r.method === 'GET'
      ? jsonResponse({ status: 'active' })
      : null,
)

let t: TestApp
let admin: Client
let tenantId: string

const channels = async () =>
  (
    await admin.get<{
      items: {
        id: string
        provider: string
        status: string
        hasCredentials: boolean
        webhookUrl: string
        providerConfigured: boolean
      }[]
    }>('/v1/whatsapp/channels')
  ).body.data.items

beforeAll(async () => {
  t = await buildTestApp({
    fetch: http.fetch,
    realProviders: true,
    env: {
      EVOLUTION_API_URL: 'http://evo.test',
      EVOLUTION_API_KEY: 'evo-key-1234',
      META_APP_SECRET: 'app-secret-123',
    },
  })
  const reg = await registerTenant(t.app)
  admin = reg.client
  tenantId = reg.tenantId
  // cada canal de WhatsApp es la vía de un número (bandeja); estas pruebas crean varios.
  await t.admin`update public.tenants set whatsapp_numbers_limit = 10 where id = ${tenantId}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('Evolution: conexión por QR y webhook', () => {
  let channelId: string
  let secret: string
  let instanceToken: string

  it('connect crea instancia + webhook (una vez) y devuelve QR; estado connecting', async () => {
    const list = await channels()
    const evo = list.find((c) => c.provider === 'evolution')
    expect(evo).toMatchObject({
      status: 'disconnected',
      hasCredentials: false,
      providerConfigured: true,
    })
    channelId = evo?.id ?? ''
    const res = await admin.post<{ status: string; qrCode: string; webhookUrl: string }>(
      `/v1/whatsapp/channels/${channelId}/connect`,
      {
        provider: 'evolution',
      },
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      status: 'connecting',
      qrCode: 'data:image/png;base64,QRBASE64',
    })
    expect(res.body.data.webhookUrl).toBe(`${API}/webhooks/whatsapp/evolution/${channelId}`)
    const create = http.calls.find((c) => c.url.endsWith('/instance/create')) as RecordedRequest
    const hook = (create.json as { webhook: { headers: Record<string, string>; url: string } })
      .webhook
    expect(hook.url).toBe(res.body.data.webhookUrl)
    // SEC-40: el webhook lleva el token PROPIO de la instancia (nunca la clave global) y la
    // instancia se crea con ese token.
    instanceToken = hook.headers.apikey ?? ''
    expect(instanceToken).not.toBe('evo-key-1234')
    expect(instanceToken.length).toBeGreaterThanOrEqual(24)
    expect((create.json as { token: string }).token).toBe(instanceToken)
    expect(create.headers.apikey).toBe('evo-key-1234')
    secret = hook.headers['x-webhook-secret'] ?? ''
    expect(secret.length).toBeGreaterThan(20)
    expect(http.calls.filter((c) => c.url.includes('/webhook/set'))).toHaveLength(0)
  })

  it('webhook sin secreto, sin apikey, con apikey distinta o con la clave global → 401', async () => {
    const body = JSON.stringify({ event: 'connection.update', data: { state: 'open' } })
    const send = (headers: Record<string, string>) =>
      t.app.request(`/webhooks/whatsapp/evolution/${channelId}`, { method: 'POST', body, headers })
    expect((await send({ 'x-webhook-secret': 'otro', apikey: instanceToken })).status).toBe(401)
    expect((await send({ 'x-webhook-secret': secret })).status).toBe(401)
    expect((await send({ 'x-webhook-secret': secret, apikey: 'no-es' })).status).toBe(401)
    expect((await send({ 'x-webhook-secret': secret, apikey: 'evo-key-1234' })).status).toBe(401)
  })

  it('CONNECTION_UPDATE open → canal conectado (la API es dueña del estado); mensajes → cola', async () => {
    const ok = await t.app.request(`/webhooks/whatsapp/evolution/${channelId}`, {
      method: 'POST',
      body: JSON.stringify({
        event: 'CONNECTION_UPDATE',
        data: { state: 'open', wuid: '573004443322@s.whatsapp.net' },
      }),
      headers: { 'x-webhook-secret': secret, apikey: instanceToken },
    })
    expect(ok.status).toBe(200)
    const evo = (await channels()).find((c) => c.id === channelId)
    expect(evo?.status).toBe('connected')
    t.queue.clear()
    const msg = await t.app.request(`/webhooks/whatsapp/evolution/${channelId}`, {
      method: 'POST',
      body: JSON.stringify({
        event: 'messages.upsert',
        data: {
          key: { remoteJid: '573001234567@s.whatsapp.net', id: 'E1', fromMe: false },
          message: { conversation: 'hola' },
        },
      }),
      headers: { 'x-webhook-secret': secret, apikey: instanceToken },
    })
    expect(await msg.json()).toMatchObject({ success: true, data: { received: 1 } })
    expect(t.queue.pending[0]).toMatchObject({
      name: JOB_NAMES.inbound,
      data: { tenantId, channelId, from: '+573001234567', text: 'hola' },
    })
  })

  it('canal o proveedor inexistente → 404', async () => {
    expect(
      (
        await t.app.request('/webhooks/whatsapp/evolution/00000000-0000-4000-8000-000000000000', {
          method: 'POST',
          body: '{}',
        })
      ).status,
    ).toBe(404)
    expect(
      (await t.app.request(`/webhooks/whatsapp/otro/${channelId}`, { method: 'POST', body: '{}' }))
        .status,
    ).toBe(404)
  })
})

describe('Meta Cloud API: credenciales cifradas, verificación y firma', () => {
  let channelId: string
  let verifyToken: string
  const accessToken = `EAAB${'x'.repeat(40)}`

  it('crea y conecta verificando credenciales; nunca devuelve el token', async () => {
    const created = await admin.post<{ id: string }>('/v1/whatsapp/channels', {
      provider: 'meta',
      name: 'Meta',
    })
    expect(created.status).toBe(201)
    channelId = created.body.data.id
    const res = await admin.post<{ status: string; verifyToken: string; phoneNumber: string }>(
      `/v1/whatsapp/channels/${channelId}/connect`,
      {
        provider: 'meta',
        phoneNumberId: '1098765432',
        wabaId: '2098765432',
        accessToken,
      },
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ status: 'connected', phoneNumber: '+573001112233' })
    verifyToken = res.body.data.verifyToken
    expect(verifyToken.length).toBeGreaterThan(10)
    const list = await admin.get('/v1/whatsapp/channels')
    expect(JSON.stringify(list.body)).not.toContain(accessToken)
    const [row] = await t.admin<
      { credentials_encrypted: string }[]
    >`select credentials_encrypted from public.whatsapp_channels where id = ${channelId}`
    expect(row?.credentials_encrypted).toMatch(/^v1\./)
    expect(row?.credentials_encrypted).not.toContain(accessToken)
  })

  it('GET de verificación: token correcto devuelve el challenge; incorrecto 403', async () => {
    const okRes = await t.app.request(
      `/webhooks/whatsapp/meta/${channelId}?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=12345`,
    )
    expect(okRes.status).toBe(200)
    expect(await okRes.text()).toBe('12345')
    const bad = await t.app.request(
      `/webhooks/whatsapp/meta/${channelId}?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`,
    )
    expect(bad.status).toBe(403)
  })

  it('POST firmado: firma inválida 401; válida 200 y encola', async () => {
    const body = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '1098765432' },
                messages: [
                  { from: '573005550000', id: 'wamid.1', type: 'text', text: { body: 'Hola' } },
                ],
              },
            },
          ],
        },
      ],
    })
    expect(
      (
        await t.app.request(`/webhooks/whatsapp/meta/${channelId}`, {
          method: 'POST',
          body,
          headers: { 'x-hub-signature-256': 'sha256=00' },
        })
      ).status,
    ).toBe(401)
    t.queue.clear()
    const res = await t.app.request(`/webhooks/whatsapp/meta/${channelId}`, {
      method: 'POST',
      body,
      headers: { 'x-hub-signature-256': signMetaBody(body, 'app-secret-123') },
    })
    expect(res.status).toBe(200)
    expect(t.queue.pending.map((j) => j.data.from)).toEqual(['+573005550000'])
  })

  it('SEC-13: lote firmado con números de dos tenants → solo se encolan los cambios de ESTE canal', async () => {
    const change = (pnid: string | null, from: string, id: string) => ({
      value: {
        ...(pnid ? { metadata: { phone_number_id: pnid } } : {}),
        messages: [{ from, id, type: 'text', text: { body: `Hola ${id}` } }],
      },
    })
    // Un solo POST con el secreto común de la app: un cambio de este número, uno de otro tenant
    // (otro número) y uno sin metadata. Antes se encolaba TODO bajo este canal.
    const body = JSON.stringify({
      entry: [
        {
          changes: [
            change('1098765432', '573005550001', 'wamid.propio'),
            change('5550001111', '573009990000', 'wamid.ajeno'),
          ],
        },
        { changes: [change(null, '573008880000', 'wamid.sin-metadata')] },
      ],
    })
    t.queue.clear()
    const res = await t.app.request(`/webhooks/whatsapp/meta/${channelId}`, {
      method: 'POST',
      body,
      headers: { 'x-hub-signature-256': signMetaBody(body, 'app-secret-123') },
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: { received: number } }).data.received).toBe(1)
    expect(t.queue.pending.map((j) => j.data.messageId)).toEqual(['wamid.propio'])
    expect(t.queue.pending.every((j) => j.data.tenantId === tenantId)).toBe(true)
  })

  it('credenciales rechazadas por Meta → 400 y el canal queda en estado error', async () => {
    const created = await admin.post<{ id: string }>('/v1/whatsapp/channels', {
      provider: 'meta',
      name: 'Meta 2',
    })
    const local = fakeFetch(() =>
      jsonResponse({ error: { message: 'Invalid OAuth access token', code: 190 } }, 401),
    )
    // Fábrica con un HTTP que simula el rechazo de Meta (token inválido, código 190).
    const prev = t.deps.integrations.providers
    t.deps.integrations.providers = createProviderFactory({ env: t.deps.env, fetch: local.fetch })
    const res = await (async () => {
      try {
        return await admin.post(`/v1/whatsapp/channels/${created.body.data.id}/connect`, {
          provider: 'meta',
          phoneNumberId: '1098765433',
          wabaId: '2098765433',
          accessToken: `EAAB${'y'.repeat(40)}`,
        })
      } finally {
        t.deps.integrations.providers = prev
      }
    })()
    expect(res.status).toBe(400)
    const ch = (await channels()).find((c) => c.id === created.body.data.id)
    expect(ch?.status).toBe('error')
  })
})

describe('Twilio: firma X-Twilio-Signature', () => {
  it('conecta, rechaza firma inválida y acepta la válida (TwiML vacío)', async () => {
    const created = await admin.post<{ id: string }>('/v1/whatsapp/channels', {
      provider: 'twilio',
      name: 'Twilio',
    })
    const id = created.body.data.id
    const authToken = 't'.repeat(32)
    const conn = await admin.post(`/v1/whatsapp/channels/${id}/connect`, {
      provider: 'twilio',
      accountSid: `AC${'1'.repeat(32)}`,
      authToken,
      fromNumber: '+14155238886',
    })
    expect(conn.status).toBe(200)
    const params = { MessageSid: 'SM123', From: 'whatsapp:+573006667788', Body: 'Hola' }
    const body = new URLSearchParams(params).toString()
    const url = `${API}/webhooks/whatsapp/twilio/${id}`
    const headers = { 'content-type': 'application/x-www-form-urlencoded' }
    expect(
      (
        await t.app.request(`/webhooks/whatsapp/twilio/${id}`, {
          method: 'POST',
          body,
          headers: { ...headers, 'x-twilio-signature': 'mala' },
        })
      ).status,
    ).toBe(401)
    t.queue.clear()
    const res = await t.app.request(`/webhooks/whatsapp/twilio/${id}`, {
      method: 'POST',
      body,
      headers: { ...headers, 'x-twilio-signature': twilioSignature(authToken, url, params) },
    })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<Response></Response>')
    expect(t.queue.pending).toHaveLength(1)
  })
})

describe('Twilio: Content SIDs de plantillas', () => {
  it('se guardan cifrados en el canal, se listan y se usan al enviar la plantilla', async () => {
    const created = await admin.post<{ id: string }>('/v1/whatsapp/channels', {
      provider: 'twilio',
      name: 'Twilio plantillas',
    })
    const id = created.body.data.id
    const sid = `HX${'a'.repeat(32)}`
    // Sin conectar aún → 409.
    expect(
      (
        await admin.call('PUT', `/v1/whatsapp/channels/${id}/templates`, {
          json: { contentSids: { cita_agendada: sid } },
        })
      ).status,
    ).toBe(409)
    const conn = await admin.post(`/v1/whatsapp/channels/${id}/connect`, {
      provider: 'twilio',
      accountSid: `AC${'2'.repeat(32)}`,
      authToken: 'u'.repeat(32),
      fromNumber: '+14155230001',
    })
    expect(conn.status, JSON.stringify(conn.body)).toBe(200)
    const bad = await admin.call('PUT', `/v1/whatsapp/channels/${id}/templates`, {
      json: { contentSids: { cita_agendada: 'HX123' } },
    })
    expect(bad.status).toBe(400)
    const put = await admin.call<{ templates: { name: string; contentSid: string | null }[] }>(
      'PUT',
      `/v1/whatsapp/channels/${id}/templates`,
      { json: { contentSids: { cita_agendada: sid, cita_cancelada: `HX${'b'.repeat(32)}` } } },
    )
    expect(put.status).toBe(200)
    const removed = await admin.call<{ templates: { name: string; contentSid: string | null }[] }>(
      'PUT',
      `/v1/whatsapp/channels/${id}/templates`,
      { json: { contentSids: { cita_cancelada: null } } },
    )
    const got = await admin.get<{
      supportsContentSids: boolean
      templates: { name: string; contentSid: string | null }[]
    }>(`/v1/whatsapp/channels/${id}/templates`)
    expect(got.body.data.supportsContentSids).toBe(true)
    // Una fila por plantilla del catálogo (sin número fijo: el catálogo crece, p. ej. ).
    expect(got.body.data.templates).toHaveLength(WHATSAPP_TEMPLATE_NAMES.length)
    expect(got.body.data.templates.find((x) => x.name === 'cita_agendada')?.contentSid).toBe(sid)
    expect(got.body.data.templates.find((x) => x.name === 'cita_cancelada')?.contentSid).toBeNull()
    expect(removed.body.data.templates).toEqual(got.body.data.templates)
    // Cifrado en la BD (el SID no aparece en claro).
    const [row] = await t.admin<{ c: string }[]>`select credentials_encrypted as c
      from public.whatsapp_channels where id = ${id}`
    expect(row?.c).not.toContain(sid)
    // Reconectar conserva los SIDs.
    await admin.post(`/v1/whatsapp/channels/${id}/connect`, {
      provider: 'twilio',
      accountSid: `AC${'2'.repeat(32)}`,
      authToken: 'u'.repeat(32),
      fromNumber: '+14155230001',
    })
    const again = await admin.get<{ templates: { name: string; contentSid: string | null }[] }>(
      `/v1/whatsapp/channels/${id}/templates`,
    )
    expect(again.body.data.templates.find((x) => x.name === 'cita_agendada')?.contentSid).toBe(sid)
    // Otro proveedor → 400.
    const evo = (await channels()).find((c) => c.provider === 'evolution')
    expect(
      (
        await admin.call('PUT', `/v1/whatsapp/channels/${evo?.id}/templates`, {
          json: { contentSids: { cita_agendada: sid } },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await admin.get<{ supportsContentSids: boolean }>(
          `/v1/whatsapp/channels/${evo?.id}/templates`,
        )
      ).body.data.supportsContentSids,
    ).toBe(false)
  })
})

describe('gestión de canales', () => {
  it('predeterminado único, desconectar y borrar', async () => {
    const list = await channels()
    const meta = list.find((c) => c.provider === 'meta')
    const res = await admin.post(`/v1/whatsapp/channels/${meta?.id}/default`)
    expect(res.status).toBe(200)
    const after = await admin.get<{ items: { id: string; isDefault: boolean }[] }>(
      '/v1/whatsapp/channels',
    )
    expect(after.body.data.items.filter((c) => c.isDefault).map((c) => c.id)).toEqual([meta?.id])
    const disc = await admin.post<{ status: string }>(
      `/v1/whatsapp/channels/${meta?.id}/disconnect`,
    )
    expect(disc.body.data.status).toBe('disconnected')
    const del = await admin.del(`/v1/whatsapp/channels/${meta?.id}`)
    expect(del.status).toBe(200)
    const final = await admin.get<{ items: { isDefault: boolean }[] }>('/v1/whatsapp/channels')
    expect(final.body.data.items.filter((c) => c.isDefault)).toHaveLength(1)
  })
})
