import { NUMBER_UNAVAILABLE_MESSAGE, type WhatsappNumber } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { processInbound } from '../../../src/modules/messaging/pipeline'
import { resolveChannel } from '../../../src/modules/whatsapp/channels'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'
import {
  evolutionWebhook,
  type FakeWhatsappHttp,
  fakeWhatsappHttp,
} from '../../support/whatsapp-fakes'

/*
 * bandejas (números) con DOS inmobiliarias: conectar por QR, desvincular conserva todo,
 * reconectar el mismo número reutiliza la bandeja, otro número en la bandeja se rechaza, el mismo
 * número por Meta se une y se elige la vía, el mismo mensaje por dos vías se registra una vez,
 * el número de A en B da un error genérico (QR y Meta), límite de números y borrar con historial
 * archiva (y volver a conectarlo la desarchiva sin perder mensajes).
 */

const PHONE_A = '+573001110000'
const WUID_A = '573001110000@s.whatsapp.net'

let t: TestApp
let http: FakeWhatsappHttp
let a: { client: Client; tenantId: string }
let b: { client: Client; tenantId: string }
let numberA: string
let evoRouteA: string

type Connect = {
  number: WhatsappNumber
  route: { id: string; status: string; qrCode: string | null }
}

const counts = async (tenantId: string) => {
  const [r] = await t.admin<{ leads: number; convs: number; msgs: number; numbers: number }[]>`
    select (select count(*)::int from public.leads where tenant_id = ${tenantId}) as leads,
           (select count(*)::int from public.conversations where tenant_id = ${tenantId}) as convs,
           (select count(*)::int from public.messages where tenant_id = ${tenantId}) as msgs,
           (select count(*)::int from public.whatsapp_numbers where tenant_id = ${tenantId}) as numbers`
  return r
}

const getNumber = async (c: Client, id: string) =>
  (await c.get<WhatsappNumber>(`/v1/whatsapp/numbers/${id}`)).body.data

beforeAll(async () => {
  http = fakeWhatsappHttp()
  t = await buildTestApp({
    fetch: http.fetch,
    realProviders: true,
    env: {
      EVOLUTION_API_URL: 'http://evo.test',
      EVOLUTION_API_KEY: 'evo-global-key',
      META_APP_ID: '1234567890',
      META_APP_SECRET: 'app-secret-123',
    },
  })
  const ra = await registerTenant(t.app, 'Inmobiliaria A bandejas')
  const rb = await registerTenant(t.app, 'Inmobiliaria B bandejas')
  a = { client: ra.client, tenantId: ra.tenantId }
  b = { client: rb.client, tenantId: rb.tenantId }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('conectar por QR y desvincular sin perder nada', () => {
  it('bandeja nueva por QR: reutiliza la provisional del registro y devuelve el QR', async () => {
    const res = await a.client.post<Connect>('/v1/whatsapp/numbers', { name: 'Ventas' })
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    numberA = res.body.data.number.id
    evoRouteA = res.body.data.route.id
    expect(res.body.data.number).toMatchObject({
      name: 'Ventas',
      phoneE164: null,
      state: 'pending',
    })
    expect(res.body.data.route).toMatchObject({
      status: 'connecting',
      qrCode: 'data:image/png;base64,QR1',
    })
    const overview = await a.client.get<{ numbersLimit: number; numbersUsed: number }>(
      '/v1/whatsapp/overview',
    )
    expect(overview.body.data).toMatchObject({ numbersLimit: 1, numbersUsed: 1 })
    const st = await a.client.get<{ qrCode: string }>(
      `/v1/whatsapp/numbers/${numberA}/routes/${evoRouteA}/status`,
    )
    expect(st.body.data.qrCode).toBe('data:image/png;base64,QR2')
  })

  it('webhook sin apikey (SEC-40) → 401; con el token de la instancia identifica el número', async () => {
    const hook = http.lastCreate(evoRouteA)
    const body = { event: 'CONNECTION_UPDATE', data: { state: 'open', wuid: WUID_A } }
    expect((await evolutionWebhook(t, evoRouteA, { ...hook, token: '' }, body)).status).toBe(401)
    expect((await evolutionWebhook(t, evoRouteA, hook, body)).status).toBe(200)
    const n = await getNumber(a.client, numberA)
    expect(n).toMatchObject({ phoneE164: PHONE_A, state: 'connected', activeRouteId: evoRouteA })
    expect(n.routes[0]).toMatchObject({ provider: 'evolution', status: 'connected', active: true })
  })

  it('límite: un número por defecto → 402 PLAN_LIMIT sin crear nada', async () => {
    const before = await counts(a.tenantId)
    const res = await a.client.post('/v1/whatsapp/numbers', {})
    expect(res.status).toBe(402)
    expect(res.body.error).toMatchObject({
      code: 'PLAN_LIMIT',
      details: { resource: 'whatsappNumbers', current: 1, limit: 1 },
    })
    expect((await counts(a.tenantId))?.numbers).toBe(before?.numbers)
  })

  it('desvincular cierra la sesión y CONSERVA bandeja, leads, conversaciones y mensajes', async () => {
    // Historial de la bandeja (lead, conversación y mensaje por esta vía).
    const [lead] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, name) values (${a.tenantId}, '+573005550000', 'Cliente A')
      returning id`
    const [conv] = await t.admin<{ id: string }[]>`
      insert into public.conversations (tenant_id, lead_id) values (${a.tenantId}, ${lead?.id ?? ''}) returning id`
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, channel_id)
      values (${a.tenantId}, ${conv?.id ?? ''}, 'user', 'Hola, ¿sigue disponible?', ${evoRouteA})`
    const [summary] = await t.admin<{ preview: string; via: string; provider: string }[]>`
      select last_message_preview as preview, last_inbound_channel_id as via, last_inbound_provider as provider
      from public.conversations where id = ${conv?.id ?? ''}`
    expect(summary).toEqual({
      preview: 'Hola, ¿sigue disponible?',
      via: evoRouteA,
      provider: 'evolution',
    })
    const before = await counts(a.tenantId)
    const res = await a.client.post<{ status: string; numberId: string }>(
      `/v1/whatsapp/numbers/${numberA}/routes/${evoRouteA}/unlink`,
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ status: 'disconnected', numberId: numberA })
    expect(
      http.calls.some((c) => c.method === 'DELETE' && c.url.includes('/instance/logout/')),
    ).toBe(true)
    expect(http.calls.some((c) => c.url.includes('/instance/delete/'))).toBe(false)
    expect(await counts(a.tenantId)).toEqual(before)
    expect(await getNumber(a.client, numberA)).toMatchObject({
      phoneE164: PHONE_A,
      state: 'disconnected',
    })
  })

  it('volver a conectar el MISMO número reutiliza la bandeja (nada nuevo)', async () => {
    const before = await counts(a.tenantId)
    const res = await a.client.post<Connect>(`/v1/whatsapp/numbers/${numberA}/connect`, {})
    expect(res.status).toBe(200)
    expect(res.body.data.route).toMatchObject({ id: evoRouteA, status: 'connecting' })
    const hook = http.lastCreate(evoRouteA)
    await evolutionWebhook(t, evoRouteA, hook, {
      event: 'CONNECTION_UPDATE',
      data: { state: 'open', wuid: WUID_A },
    })
    expect(await getNumber(a.client, numberA)).toMatchObject({ id: numberA, state: 'connected' })
    expect(await counts(a.tenantId)).toEqual(before)
  })

  it('protección de número nuevo: nunca se pone sola; el admin la activa y la quita', async () => {
    // Ya identificado por QR (prueba anterior): un número viejo no queda «nuevo» por conectarse.
    expect((await getNumber(a.client, numberA)).warmupUntil).toBeNull()
    const on = await a.client.patch<{ warmupUntil: string | null }>(
      `/v1/whatsapp/numbers/${numberA}`,
      { newNumberProtection: true },
    )
    expect(on.status).toBe(200)
    const days = (Date.parse(on.body.data.warmupUntil ?? '') - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(6.9)
    expect(days).toBeLessThanOrEqual(7)
    const off = await a.client.patch<{ warmupUntil: string | null }>(
      `/v1/whatsapp/numbers/${numberA}`,
      { newNumberProtection: false },
    )
    expect(off.body.data.warmupUntil).toBeNull()
  })

  it('otro número escaneado en la bandeja → rechazado, la bandeja sigue con el suyo', async () => {
    await a.client.post(`/v1/whatsapp/numbers/${numberA}/connect`, {})
    const hook = http.lastCreate(evoRouteA)
    await evolutionWebhook(t, evoRouteA, hook, {
      event: 'CONNECTION_UPDATE',
      data: { state: 'open', wuid: '573009998888@s.whatsapp.net' },
    })
    const n = await getNumber(a.client, numberA)
    expect(n.phoneE164).toBe(PHONE_A)
    expect(n.routes[0]?.status).toBe('error')
    expect(n.routes[0]?.lastError).toContain('no es el número de esta bandeja')
    // Se reconecta el correcto para lo que sigue.
    await a.client.post(`/v1/whatsapp/numbers/${numberA}/connect`, {})
    await evolutionWebhook(t, evoRouteA, http.lastCreate(evoRouteA), {
      event: 'CONNECTION_UPDATE',
      data: { state: 'open', wuid: WUID_A },
    })
    expect((await getNumber(a.client, numberA)).state).toBe('connected')
  })
})

describe('mismo número por Meta: se une y se elige la vía', () => {
  let metaRouteA: string

  it('"pega el token" descubre el número y avisa que se une a la bandeja existente', async () => {
    const res = await a.client.post<{ discovery: boolean; numbers: Record<string, unknown>[] }>(
      '/v1/whatsapp/meta/discover',
      { accessToken: http.metaToken },
    )
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data.discovery).toBe(true)
    expect(res.body.data.numbers).toEqual([
      expect.objectContaining({
        phoneNumberId: http.metaPhoneNumberId,
        phoneE164: PHONE_A,
        availability: 'joins',
        numberId: numberA,
        activeProvider: 'evolution',
      }),
    ])
    expect(JSON.stringify(res.body)).not.toContain(http.metaToken)
  })

  it('conectar por Meta se une (sin duplicar) y queda EN ESPERA hasta elegir', async () => {
    const before = await counts(a.tenantId)
    const res = await a.client.post<Connect>('/v1/whatsapp/meta/connect', {
      accessToken: http.metaToken,
      wabaId: http.metaWabaId,
      phoneNumberId: http.metaPhoneNumberId,
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    metaRouteA = res.body.data.route.id
    expect(res.body.data.number).toMatchObject({
      id: numberA,
      activeRouteId: evoRouteA,
      routeChoiceNeeded: true,
    })
    expect(res.body.data.number.routes.map((r) => r.provider).sort()).toEqual(['evolution', 'meta'])
    expect(await counts(a.tenantId)).toEqual(before)
    const sub = http.calls.find((c) => c.url.endsWith(`/${http.metaWabaId}/subscribed_apps`))
    const hook = (sub?.json ?? {}) as { override_callback_uri?: string; verify_token?: string }
    expect(hook.override_callback_uri).toContain(`/webhooks/whatsapp/meta/${metaRouteA}`)
    expect(hook.verify_token?.length).toBeGreaterThan(20)
  })

  it('elegir la vía activa: los envíos salen por Meta; nada más cambia', async () => {
    const res = await a.client.post<WhatsappNumber>(
      `/v1/whatsapp/numbers/${numberA}/active-route`,
      {
        routeId: metaRouteA,
      },
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ activeRouteId: metaRouteA, routeChoiceNeeded: false })
    const resolved = await resolveChannel(t.deps, a.tenantId, { channelId: evoRouteA })
    expect(resolved?.row.id).toBe(metaRouteA)
  })

  it('el mismo mensaje por las dos vías se registra UNA vez', async () => {
    const ts = new Date().toISOString()
    const base = {
      tenantId: a.tenantId,
      channelType: 'whatsapp' as const,
      from: '+573005551234',
      replyTo: '+573005551234',
      type: 'text' as const,
      text: 'Hola, me interesa el apartamento',
      mediaRef: null,
      fromMe: false,
      isGroup: false,
      buttonPayload: null,
      senderName: 'Cliente dos vías',
      timestamp: ts,
    }
    await processInbound(t.deps, {
      ...base,
      channelId: evoRouteA,
      provider: 'evolution',
      messageId: 'E-DUP-1',
    })
    await processInbound(t.deps, {
      ...base,
      channelId: metaRouteA,
      provider: 'meta',
      messageId: 'wamid.DUP1',
    })
    const [r] = await t.admin<{ n: number; leads: number }[]>`
      select (select count(*)::int from public.messages where tenant_id = ${a.tenantId}
                and content = 'Hola, me interesa el apartamento') as n,
             (select count(*)::int from public.leads where tenant_id = ${a.tenantId}
                and phone = '+573005551234') as leads`
    expect(r).toEqual({ n: 1, leads: 1 })
  })
})

describe('dos inmobiliarias: el número de A en B', () => {
  it('B escanea el QR con el celular de A → error genérico, instancia de B borrada, A intacta', async () => {
    const before = await counts(a.tenantId)
    const res = await b.client.post<Connect>('/v1/whatsapp/numbers', {})
    expect(res.status).toBe(201)
    const routeB = res.body.data.route.id
    await evolutionWebhook(t, routeB, http.lastCreate(routeB), {
      event: 'CONNECTION_UPDATE',
      data: { state: 'open', wuid: WUID_A },
    })
    const nb = await getNumber(b.client, res.body.data.number.id)
    expect(nb.phoneE164).toBeNull()
    expect(nb.routes[0]).toMatchObject({ status: 'error', lastError: NUMBER_UNAVAILABLE_MESSAGE })
    expect(
      http.calls.some(
        (c) => c.url.includes('/instance/delete/') && c.url.includes(routeB.slice(0, 8)),
      ),
    ).toBe(true)
    expect(await counts(a.tenantId)).toEqual(before)
    expect((await getNumber(a.client, numberA)).state).toBe('connected')
  })

  it('B conecta por Meta el número de A → el MISMO error genérico y nada guardado', async () => {
    const before = await counts(b.tenantId)
    const res = await b.client.post('/v1/whatsapp/meta/connect', {
      accessToken: http.metaToken,
      wabaId: http.metaWabaId,
      phoneNumberId: http.metaPhoneNumberId,
    })
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({
      code: 'CONFLICT',
      message: NUMBER_UNAVAILABLE_MESSAGE,
      details: { reason: 'number_unavailable' },
    })
    expect(await counts(b.tenantId)).toEqual(before)
    const disc = await b.client.post<{
      numbers: { availability: string; numberId: string | null }[]
    }>('/v1/whatsapp/meta/discover', { accessToken: http.metaToken })
    expect(disc.body.data.numbers[0]).toMatchObject({ availability: 'unavailable', numberId: null })
  })

  it('B lee/borra la bandeja de A → 404 idéntico a una inexistente', async () => {
    const missing = '00000000-0000-4000-8000-000000000000'
    for (const [method, path] of [
      ['GET', `/v1/whatsapp/numbers/${numberA}`],
      ['POST', `/v1/whatsapp/numbers/${numberA}/connect`],
      ['POST', `/v1/whatsapp/numbers/${numberA}/routes/${evoRouteA}/unlink`],
    ] as const) {
      const opts = method === 'GET' ? {} : { json: {} }
      const foreign = await b.client.call(method, path, opts)
      const none = await b.client.call(method, path.replace(numberA, missing), opts)
      expect(foreign.status, path).toBe(404)
      expect(foreign.body).toEqual(none.body)
    }
    const del = await b.client.call('DELETE', `/v1/whatsapp/numbers/${numberA}`, {
      json: { confirm: true },
    })
    expect(del.status).toBe(404)
    expect((await getNumber(a.client, numberA)).id).toBe(numberA)
  })

  it('B borra su bandeja sin historial (con confirmación explícita) → se borra', async () => {
    const list = await b.client.get<{ items: WhatsappNumber[] }>('/v1/whatsapp/numbers')
    const id = list.body.data.items[0]?.id ?? ''
    const noConfirm = await b.client.call('DELETE', `/v1/whatsapp/numbers/${id}`, { json: {} })
    expect(noConfirm.status).toBe(400)
    const res = await b.client.call<{ outcome: string }>('DELETE', `/v1/whatsapp/numbers/${id}`, {
      json: { confirm: true },
    })
    expect(res.body.data).toEqual({ id, outcome: 'deleted' })
  })
})

describe('borrar con historial archiva; volver a conectarlo la desarchiva', () => {
  it('A borra su bandeja con historial → archivada, datos intactos, sale del límite', async () => {
    const before = await counts(a.tenantId)
    const res = await a.client.call<{ outcome: string }>(
      'DELETE',
      `/v1/whatsapp/numbers/${numberA}`,
      {
        json: { confirm: true },
      },
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ id: numberA, outcome: 'archived' })
    expect(await counts(a.tenantId)).toEqual(before)
    const live = await a.client.get<{ items: unknown[] }>('/v1/whatsapp/numbers')
    expect(live.body.data.items).toHaveLength(0)
    const archived = await a.client.get<{ items: WhatsappNumber[] }>(
      '/v1/whatsapp/numbers?archived=true',
    )
    expect(archived.body.data.items[0]).toMatchObject({
      id: numberA,
      state: 'archived',
      isDefault: false,
    })
    const [creds] = await t.admin<
      { n: number }[]
    >`select count(*)::int as n from public.whatsapp_channels
      where number_id = ${numberA} and (credentials_encrypted is not null or external_id is not null)`
    expect(creds?.n).toBe(0)
  })

  it('una bandeja nueva con el mismo número se une a la archivada (mismo id, mensajes conservados)', async () => {
    const res = await a.client.post<Connect>('/v1/whatsapp/numbers', {})
    expect(res.status).toBe(201)
    const route = res.body.data.route.id
    expect(res.body.data.number.id).not.toBe(numberA)
    await evolutionWebhook(t, route, http.lastCreate(route), {
      event: 'CONNECTION_UPDATE',
      data: { state: 'open', wuid: WUID_A },
    })
    const n = await getNumber(a.client, numberA)
    expect(n).toMatchObject({ id: numberA, archivedAt: null, phoneE164: PHONE_A })
    expect(n.routes.find((r) => r.provider === 'evolution')?.id).toBe(route)
    const [r] = await t.admin<{ provisional: number; viaNew: number }[]>`
      select (select count(*)::int from public.whatsapp_numbers where id = ${res.body.data.number.id}) as provisional,
             (select count(*)::int from public.messages where channel_id = ${route}) as "viaNew"`
    expect(r?.provisional).toBe(0)
    expect(r?.viaNew).toBeGreaterThan(0)
    // La ventana del QR sigue preguntando con la bandeja provisional (ya no existe): responde el
    // estado real de la vía y a qué bandeja quedó unida (antes: 404 y la ventana se congelaba).
    const st = await a.client.get<{ status: string; numberId: string }>(
      `/v1/whatsapp/numbers/${res.body.data.number.id}/routes/${route}/status`,
    )
    expect(st.status).toBe(200)
    // (El estado lo refresca el proveedor falso, que sigue en «connecting»; aquí importa la bandeja.)
    expect(st.body.data.numberId).toBe(numberA)
    // Una vía inexistente sigue siendo el mismo 404.
    const ghost = await a.client.get(
      `/v1/whatsapp/numbers/${numberA}/routes/00000000-0000-4000-8000-000000000000/status`,
    )
    expect(ghost.status).toBe(404)
  })
})
