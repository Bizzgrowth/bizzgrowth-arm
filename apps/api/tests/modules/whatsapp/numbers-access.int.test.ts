import { randomUUID } from 'node:crypto'
import type { WhatsappNumber } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { signMetaBody } from '../../../src/integrations/whatsapp'
import { processInbound } from '../../../src/modules/messaging/pipeline'
import { channelAad, hashSecret } from '../../../src/modules/whatsapp/channels'
import { urls } from '../../support/db/helpers'
import { Client, cleanupTestData, ORIGIN, registerTenant } from '../../support/int-app'
import { platformAdminClient } from '../../support/platform-admin'

/*
 * bandejas: ruta × rol (admin gestiona; asesor y solo lectura ven el estado sin datos
 * técnicos; lo que no pueden = el 404 genérico), límite fijado por la plataforma, SEC-40 (gracia
 * de las vías anteriores), modo prueba y la URL compartida de WhatsApp Cloud API.
 */

let t: TestApp
let owner: ReturnType<typeof createSqlClient>
const clients = new Map<'admin' | 'agent' | 'read_only', Client>()
const who = (role: 'admin' | 'agent' | 'read_only'): Client => {
  const client = clients.get(role)
  if (!client) throw new Error(`sin sesión de ${role}`)
  return client
}
let c: { client: Client; tenantId: string }
let numberC: WhatsappNumber

beforeAll(async () => {
  t = await buildTestApp({
    env: {
      BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN,
      META_APP_SECRET: 'app-secret-123',
      META_WEBHOOK_VERIFY_TOKEN: 'verify-token-compartido',
    },
  })
  owner = createSqlClient(urls().owner, { max: 1 })
  const logins = {
    admin: ['admin@andina-propiedades.test', 'Admin123!Dev'],
    agent: ['agente@andina-propiedades.test', 'Agente123!Dev'],
    read_only: ['consulta@andina-propiedades.test', 'Lectura123!Dev'],
  } as const
  for (const [role, [email, password]] of Object.entries(logins)) {
    const client = new Client(t.app)
    await client.signIn(email, password)
    clients.set(role as 'admin' | 'agent' | 'read_only', client)
  }
  const reg = await registerTenant(t.app, 'Inmobiliaria C bandejas')
  c = { client: reg.client, tenantId: reg.tenantId }
  numberC = (await c.client.get<{ items: WhatsappNumber[] }>('/v1/whatsapp/numbers')).body.data
    .items[0] as WhatsappNumber
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('ruta × rol', () => {
  it('todos ven las bandejas; solo admin ve los datos técnicos', async () => {
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      const res = await who(role).get<{ items: WhatsappNumber[] }>('/v1/whatsapp/numbers')
      expect(res.status, role).toBe(200)
      const route = res.body.data.items[0]?.routes[0]
      expect(route?.provider, role).toBe('evolution')
      if (role === 'admin') expect(route?.externalId).toBe('andina-propiedades')
      else expect(route?.externalId, role).toBeNull()
      expect((await who(role).get('/v1/whatsapp/overview')).status, role).toBe(200)
    }
  })

  it('conectar, desvincular, borrar y elegir vía: asesor y solo lectura → 403 genérico; API key → 404 genérico', async () => {
    const list = await who('admin').get<{ items: WhatsappNumber[] }>('/v1/whatsapp/numbers')
    const n = list.body.data.items[0] as WhatsappNumber
    const routeId = n.routes[0]?.id ?? randomUUID()
    // Matriz de permisos (decideAccess): quien VE el recurso y no puede la acción → 403 genérico;
    // quien no lo ve (API keys: fuera de la API pública) → el mismo 404 que una ruta inexistente.
    const missing = await who('agent').get(`/v1/no-existe-${randomUUID()}`)
    const key = await who('admin').post<{ key: string }>('/v1/api-keys', {
      name: `bandejas-${randomUUID().slice(0, 6)}`,
      scopes: ['read', 'write'],
    })
    expect(key.status, JSON.stringify(key.body)).toBe(201)
    const viaKey = (method: string, path: string) =>
      t.app.request(path, {
        method,
        headers: {
          Authorization: `Bearer ${key.body.data.key}`,
          'Content-Type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body: '{}' }),
      })
    const keyMissing = await (await viaKey('GET', `/v1/no-existe-${randomUUID()}`)).json()
    for (const [method, path] of [
      ['GET', '/v1/whatsapp/numbers'],
      ['GET', '/v1/whatsapp/overview'],
      ['POST', '/v1/whatsapp/numbers'],
    ] as const) {
      const res = await viaKey(method, path)
      expect(res.status, `api key ${method} ${path}`).toBe(404)
      expect(await res.json()).toEqual(keyMissing)
    }
    let forbidden: unknown = null
    const attempts: [string, string, unknown][] = [
      ['POST', '/v1/whatsapp/numbers', {}],
      ['PATCH', `/v1/whatsapp/numbers/${n.id}`, { name: 'x' }],
      ['DELETE', `/v1/whatsapp/numbers/${n.id}`, { confirm: true }],
      ['POST', `/v1/whatsapp/numbers/${n.id}/connect`, {}],
      ['POST', `/v1/whatsapp/numbers/${n.id}/active-route`, { routeId }],
      ['GET', `/v1/whatsapp/numbers/${n.id}/routes/${routeId}/status`, undefined],
      ['POST', `/v1/whatsapp/numbers/${n.id}/routes/${routeId}/unlink`, {}],
      ['DELETE', `/v1/whatsapp/numbers/${n.id}/routes/${routeId}`, { confirm: true }],
      ['POST', '/v1/whatsapp/meta/discover', { accessToken: `EAAG${'x'.repeat(30)}` }],
    ]
    for (const role of ['agent', 'read_only'] as const) {
      for (const [method, path, json] of attempts) {
        const res = await who(role).call(method, path, json === undefined ? {} : { json })
        expect(res.status, `${role} ${method} ${path}`).toBe(403)
        forbidden ??= res.body
        expect(res.body, `${role} ${method} ${path}`).toEqual(forbidden)
        expect(res.body).not.toEqual(missing.body)
      }
    }
    expect((await getRoute(n.id, routeId)).status).toBe('disconnected')
  })
})

const getRoute = async (numberId: string, routeId: string) => {
  const [r] = await t.admin<{ status: string }[]>`
    select status from public.whatsapp_channels where id = ${routeId} and number_id = ${numberId}`
  return r ?? { status: 'none' }
}

describe('límite de números fijado por la plataforma', () => {
  it('la plataforma lo amplía; la inmobiliaria crea otro; no se puede bajar de lo que usa', async () => {
    // La bandeja del registro ya tiene número (ya no es reutilizable): límite 1 alcanzado.
    await t.admin`update public.whatsapp_numbers set phone_e164 = '+573002220000' where id = ${numberC.id}`
    const full = await c.client.post('/v1/whatsapp/channels', { provider: 'twilio' })
    expect(full.status).toBe(402)
    const platform = await platformAdminClient(t, owner)
    const up = await platform.patch<{ whatsappNumbers: { limit: number; used: number } }>(
      `/platform/tenants/${c.tenantId}`,
      { whatsappNumbersLimit: 2 },
    )
    expect(up.status, JSON.stringify(up.body)).toBe(200)
    expect(up.body.data.whatsappNumbers).toEqual({ limit: 2, used: 1 })
    expect((await c.client.post('/v1/whatsapp/channels', { provider: 'twilio' })).status).toBe(201)
    const down = await platform.patch(`/platform/tenants/${c.tenantId}`, {
      whatsappNumbersLimit: 1,
    })
    expect(down.status).toBe(409)
    // La inmobiliaria no puede cambiar su propio límite (ni por SQL: sin UPDATE en la columna).
    const own = await c.client.patch('/v1/tenant', { whatsappNumbersLimit: 50 })
    expect([200, 400]).toContain(own.status)
    const [lim] = await t.admin<
      { l: number }[]
    >`select whatsapp_numbers_limit as l from public.tenants where id = ${c.tenantId}`
    expect(lim?.l).toBe(2)
  })
})

describe('SEC-40: vías Evolution anteriores al token por instancia', () => {
  const secret = 'secreto-anterior-1234'
  const body = JSON.stringify({
    event: 'messages.upsert',
    data: {
      key: { remoteJid: '573007770001@s.whatsapp.net', id: 'LEG-1', fromMe: false },
      message: { conversation: 'hola' },
    },
  })
  const post = (routeId: string, headers: Record<string, string>) =>
    t.app.request(`/webhooks/whatsapp/evolution/${routeId}`, { method: 'POST', body, headers })

  it('sin token: se aceptan sin `apikey` durante la gracia y luego 401; el panel pide reconectar', async () => {
    const routeId = numberC.routes[0]?.id ?? ''
    const creds = t.deps.cipher.encryptJson({}, channelAad(c.tenantId, routeId))
    await t.admin`update public.whatsapp_channels
      set credentials_encrypted = ${creds}, webhook_secret_hash = ${hashSecret(secret)}, external_id = ${`inmo-c-${routeId.slice(0, 8)}`}
      where id = ${routeId}`
    expect((await post(routeId, { 'x-webhook-secret': secret })).status).toBe(200)
    expect((await post(routeId, { 'x-webhook-secret': secret, apikey: 'otra' })).status).toBe(401)
    const n = await c.client.get<WhatsappNumber>(`/v1/whatsapp/numbers/${numberC.id}`)
    expect(n.body.data.routes[0]?.requiresReconnect).toBe(true)
    await t.admin`update public.whatsapp_numbers set created_at = now() - interval '8 days' where id = ${numberC.id}`
    expect((await post(routeId, { 'x-webhook-secret': secret })).status).toBe(401)
  })
})

describe('modo prueba del número', () => {
  it('el mensaje queda guardado; el asistente solo responde a los celulares de prueba', async () => {
    const routeId = numberC.routes[0]?.id ?? ''
    await t.admin`update public.whatsapp_channels set status = 'connected', connected_at = now() where id = ${routeId}`
    const patch = await c.client.patch(`/v1/whatsapp/numbers/${numberC.id}`, {
      testMode: true,
      testContacts: ['+573001112222'],
    })
    expect(patch.status, JSON.stringify(patch.body)).toBe(200)
    t.queue.clear()
    const job = (from: string, id: string) => ({
      tenantId: c.tenantId,
      channelId: routeId,
      provider: 'evolution' as const,
      channelType: 'whatsapp' as const,
      from,
      replyTo: from,
      messageId: id,
      type: 'text' as const,
      text: 'Hola, busco apartamento',
      mediaRef: null,
      fromMe: false,
      isGroup: false,
      buttonPayload: null,
      senderName: null,
      timestamp: new Date().toISOString(),
    })
    await processInbound(t.deps, job('+573009990000', 'TM-1'))
    expect(t.queue.pending.filter((j) => j.name === JOB_NAMES.reply)).toHaveLength(0)
    await processInbound(t.deps, job('+573001112222', 'TM-2'))
    expect(t.queue.pending.filter((j) => j.name === JOB_NAMES.reply)).toHaveLength(1)
    const [r] = await t.admin<{ n: number; via: number }[]>`
      select count(*)::int as n, count(*) filter (where channel_id = ${routeId})::int as via
      from public.messages where tenant_id = ${c.tenantId} and content = 'Hola, busco apartamento'`
    expect(r).toEqual({ n: 2, via: 2 })
  })
})

describe('URL compartida de WhatsApp Cloud API (/webhooks/whatsapp/meta)', () => {
  it('verificación, firma y enrutado por phone_number_id', async () => {
    const ok = await t.app.request(
      '/webhooks/whatsapp/meta?hub.mode=subscribe&hub.verify_token=verify-token-compartido&hub.challenge=42',
    )
    expect(await ok.text()).toBe('42')
    expect(
      (
        await t.app.request(
          '/webhooks/whatsapp/meta?hub.mode=subscribe&hub.verify_token=no&hub.challenge=1',
        )
      ).status,
    ).toBe(403)
    const [route] = await t.admin<{ id: string }[]>`
      insert into public.whatsapp_channels (tenant_id, number_id, provider, name, status, external_id)
      values (${c.tenantId}, ${numberC.id}, 'meta', 'API', 'connected', '7000000001') returning id`
    const body = (pnid: string) =>
      JSON.stringify({
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: pnid },
                  messages: [
                    {
                      from: '573005550101',
                      id: `wamid.${pnid}`,
                      type: 'text',
                      text: { body: 'Hola' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
    const send = (raw: string, sig = signMetaBody(raw, 'app-secret-123')) =>
      t.app.request('/webhooks/whatsapp/meta', {
        method: 'POST',
        body: raw,
        headers: { 'x-hub-signature-256': sig },
      })
    expect((await send(body('7000000001'), 'sha256=00')).status).toBe(401)
    t.queue.clear()
    const res = await send(body('7000000001'))
    expect(await res.json()).toMatchObject({ data: { received: 1 } })
    expect(t.queue.pending[0]?.data).toMatchObject({ tenantId: c.tenantId, channelId: route?.id })
    const unknown = await send(body('7999999999'))
    expect(await unknown.json()).toMatchObject({ data: { received: 0 } })
  })
})
