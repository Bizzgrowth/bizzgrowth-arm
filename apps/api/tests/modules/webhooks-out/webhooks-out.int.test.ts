import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  type ApiKeyCreated,
  type Paginated,
  WEBHOOK_SECRET_RE,
  type WebhookDelivery,
  type WebhookEndpoint,
  type WebhookEndpointCreated,
  type WebhookEvent,
} from '@inmobiliaria/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import {
  dispatchWebhookDeliveries,
  purgeWebhookDeliveries,
} from '../../../src/modules/webhooks-out/dispatcher'
import { verifySignature } from '../../../src/modules/webhooks-out/signature'
import { webhookNet } from '../../../src/modules/webhooks-out/ssrf'
import { Client, cleanupTestData, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Webhooks salientes contra un RECEPTOR HTTP REAL en 127.0.0.1:18222 (permitido solo por
 * WEBHOOKS_ALLOW_LOCAL_TARGETS en pruebas/desarrollo). Dos tenants: cada receptor recibe SOLO
 * los eventos de su tenant, firmados con su secreto.
 */

const PORT = 18222
const BASE = `http://127.0.0.1:${PORT}`

interface Received {
  path: string
  headers: IncomingHttpHeaders
  body: string
}
const received: Received[] = []
/** Código de respuesta por ruta (200 por defecto). */
const statusFor = new Map<string, number>()
let server: Server

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let epA: WebhookEndpointCreated
let epB: WebhookEndpointCreated

const now = () => t.clock.set(new Date(Date.now() + 1000))
/** Solo los tenants de esta prueba: el despacho y la purga nunca tocan las entregas del seed. */
const mine = () => [A.tenantId, B.tenantId]

async function drain() {
  now()
  // el outbox no se filtra por tenant y, en la suite completa, la copia del trabajador trae
  // los eventos pendientes de los archivos anteriores (casi ninguno los despacha), que salen antes
  // que los de esta prueba (orden por `available_at`). Se vacía del todo: con el reloj congelado
  // cada evento se reclama una sola vez por vuelta, así que termina; el tope solo evita un bucle
  // infinito y falla en voz alta (antes, 20 vueltas fijas podían dejar fuera los eventos propios).
  for (let i = 0; ; i++) {
    const r = await dispatchOutbox(t.deps, { limit: 100 })
    if (r.processed + r.failed + r.dead === 0) break
    if (i >= 1000) throw new Error('el outbox no se vacía tras 1000 vueltas')
  }
  // el fan-out crea cada entrega con `next_attempt_at = now()` de la BASE (hora real) y el
  // reloj de la prueba quedó congelado en el `now()` de arriba (+1 s). Si vaciar el outbox tarda
  // más de 1 s (los pendientes de otros archivos, máquina cargada), la entrega del 2.º tenant
  // quedaba «en el futuro» para ese reloj y no salía («succeeded 1 de 2»). Se toma la hora de nuevo.
  now()
  return dispatchWebhookDeliveries(t.deps, { limit: 100, tenantIds: mine() })
}

let seq = 0
const phone = () => `+57321${String(1_000_000 + seq++)}`

const deliveriesOf = (c: Client, id: string) =>
  c.get<Paginated<WebhookDelivery>>(`/v1/webhook-endpoints/${id}/deliveries?pageSize=100`)

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c: Buffer) => {
      body += c.toString('utf8')
    })
    req.on('end', () => {
      const path = req.url ?? '/'
      received.push({ path, headers: req.headers, body })
      res.statusCode = statusFor.get(path) ?? 200
      res.end('ok')
    })
  })
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve))
  expect((server.address() as AddressInfo).port).toBe(PORT)
  t = await buildTestApp({
    constants: {
      WEBHOOKS_ALLOW_LOCAL_TARGETS: true,
      WEBHOOK_MAX_ATTEMPTS: 3,
      WEBHOOK_DISABLE_AFTER_FAILURES: 5,
      WEBHOOK_DISABLE_MIN_HOURS: 0,
      WEBHOOK_TIMEOUT_MS: 3000,
    },
  })
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
  await drain()
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('gestión de endpoints', () => {
  it('crear: secreto whsec_ UNA vez, cifrado en BD y fuera de la auditoría', async () => {
    const res = await A.client.post<WebhookEndpointCreated>('/v1/webhook-endpoints', {
      url: `${BASE}/a`,
      description: 'CRM de A',
      events: ['lead.created', 'appointment.created', 'lead.created'],
    })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    epA = res.body.data
    expect(epA.secret).toMatch(WEBHOOK_SECRET_RE)
    expect(epA).toMatchObject({
      status: 'active',
      events: ['lead.created', 'appointment.created'],
      secretPrefix: epA.secret.slice(0, 14),
    })
    const [row] = await t.admin<{ secret_encrypted: string }[]>`
      select secret_encrypted from public.webhook_endpoints where id = ${epA.id}`
    expect(row?.secret_encrypted).toMatch(/^v1\./)
    expect(row?.secret_encrypted).not.toContain(epA.secret.slice(6))
    const [leak] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where diff::text like ${`%${epA.secret.slice(6)}%`}`
    expect(leak?.n).toBe(0)
    const [aud] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where entity_id = ${epA.id} and action = 'webhook_endpoint.created'`
    expect(aud?.n).toBe(1)
    const list = await A.client.get<{ items: WebhookEndpoint[] }>('/v1/webhook-endpoints')
    expect(list.body.data.items).toHaveLength(1)
    expect(list.body.data.items[0]).not.toHaveProperty('secret')

    const resB = await B.client.post<WebhookEndpointCreated>('/v1/webhook-endpoints', {
      url: `${BASE}/b`,
      events: ['lead.created'],
    })
    expect(resB.status).toBe(201)
    epB = resB.body.data
  })

  it('SSRF al guardar: IPs privadas, metadatos y DNS a red interna → 400', async () => {
    for (const url of [
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.5/hook',
      'http://192.168.1.20/hook',
      'http://172.17.0.1:5432/',
      'https://usuario:clave@hooks.ejemplo.com/x',
      'https://postgres.internal/x',
    ]) {
      const res = await A.client.post('/v1/webhook-endpoints', { url, events: ['lead.created'] })
      expect(res.status, url).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    }
    vi.spyOn(webhookNet, 'resolve').mockResolvedValue([{ address: '10.20.0.3', family: 4 }])
    const dns = await A.client.post('/v1/webhook-endpoints', {
      url: 'https://interno.ejemplo.com/hook',
      events: ['lead.created'],
    })
    expect(dns.status).toBe(400)
    expect(dns.body.error.message).toContain('resuelve a una dirección privada')
    // Sin eventos o evento interno → 400.
    expect(
      (await A.client.post('/v1/webhook-endpoints', { url: `${BASE}/a`, events: [] })).status,
    ).toBe(400)
    expect(
      (
        await A.client.post('/v1/webhook-endpoints', {
          url: `${BASE}/a`,
          events: ['billing.lead_quota_alert'],
        })
      ).status,
    ).toBe(400)
  })

  it('solo admin: agente y solo lectura → 404; API key → 404; B no ve los de A', async () => {
    for (const role of ['agent', 'read_only'] as const) {
      const { client } = await addMember({ ...t, storageRoot: '' }, A.client, role)
      for (const res of [
        await client.get('/v1/webhook-endpoints'),
        await client.post('/v1/webhook-endpoints', { url: `${BASE}/x`, events: ['lead.created'] }),
        await client.post(`/v1/webhook-endpoints/${epA.id}/test`),
        await client.get(`/v1/webhook-endpoints/${epA.id}/deliveries`),
      ]) {
        expect(res.status).toBe(404)
        expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'Recurso no encontrado' })
      }
    }
    const key = await A.client.post<ApiKeyCreated>('/v1/api-keys', {
      name: 'Integración',
      scopes: ['*'],
    })
    const viaKey = await new Client(t.app).call('GET', '/v1/webhook-endpoints', {
      headers: { Authorization: `Bearer ${key.body.data.key}` },
    })
    expect(viaKey.status).toBe(404)
    for (const res of [
      await B.client.get(`/v1/webhook-endpoints/${epA.id}`),
      await B.client.patch(`/v1/webhook-endpoints/${epA.id}`, { description: 'x' }),
      await B.client.post(`/v1/webhook-endpoints/${epA.id}/rotate-secret`),
      await B.client.post(`/v1/webhook-endpoints/${epA.id}/test`),
      await B.client.get(`/v1/webhook-endpoints/${epA.id}/deliveries`),
      await B.client.del(`/v1/webhook-endpoints/${epA.id}`),
    ]) {
      expect(res.status).toBe(404)
    }
    const listB = await B.client.get<{ items: WebhookEndpoint[] }>('/v1/webhook-endpoints')
    expect(listB.body.data.items.map((e) => e.id)).toEqual([epB.id])
  })
})

describe('entregas firmadas con 2 tenants', () => {
  it('cada receptor recibe SOLO los eventos de su tenant, con firma verificable', async () => {
    received.length = 0
    const la = await A.client.post<{ id: string }>('/v1/leads', {
      dataAuthorization: true,
      phone: phone(),
      name: 'Ana',
    })
    const lb = await B.client.post<{ id: string }>('/v1/leads', {
      dataAuthorization: true,
      phone: phone(),
      name: 'Beto',
    })
    expect([la.status, lb.status]).toEqual([201, 201])
    const r = await drain()
    expect(r).toMatchObject({ succeeded: 2, retrying: 0, dead: 0 })
    expect(received.map((x) => x.path).sort()).toEqual(['/a', '/b'])
    for (const [path, ep, tenant, leadId] of [
      ['/a', epA, A.tenantId, la.body.data.id],
      ['/b', epB, B.tenantId, lb.body.data.id],
    ] as const) {
      const req = received.find((x) => x.path === path)
      if (!req) throw new Error(`sin entrega en ${path}`)
      const body = JSON.parse(req.body) as WebhookEvent
      expect(body).toMatchObject({
        type: 'lead.created',
        tenantId: tenant,
        data: { leadId, source: 'manual', overPlan: false },
      })
      expect(req.headers['x-inmo-event']).toBe('lead.created')
      expect(req.headers['x-inmo-event-id']).toBe(body.id)
      expect(req.headers['user-agent']).toContain('BizzgrowthARM-Webhooks')
      const sig = String(req.headers['x-inmo-signature'])
      expect(sig).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
      expect(verifySignature(ep.secret, sig, req.body)).toBe(true)
      // El secreto del OTRO tenant no la valida.
      expect(verifySignature(ep === epA ? epB.secret : epA.secret, sig, req.body)).toBe(false)
    }
    const hist = await deliveriesOf(A.client, epA.id)
    expect(hist.body.data.items[0]).toMatchObject({
      eventType: 'lead.created',
      status: 'succeeded',
      attempts: 1,
      responseStatus: 200,
      payloadAvailable: true,
    })
    expect(hist.body.data.items[0]?.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('un evento no suscrito no se envía; un reintento del outbox no duplica', async () => {
    received.length = 0
    const lead = await A.client.post<{ id: string }>('/v1/leads', {
      dataAuthorization: true,
      phone: phone(),
    })
    await drain()
    expect(received).toHaveLength(1)
    // lead.status_changed: A no está suscrito.
    await A.client.patch(`/v1/leads/${lead.body.data.id}/status`, { status: 'contacted' })
    await drain()
    expect(received).toHaveLength(1)
    // Volver a despachar el mismo evento (reintento del outbox) no crea otra entrega.
    await t.admin`update public.outbox_events set processed_at = null, available_at = now() - interval '1 second'
      where tenant_id = ${A.tenantId} and type = 'lead.created' and payload->>'leadId' = ${lead.body.data.id}`
    await drain()
    expect(received).toHaveLength(1)
  })

  it('"Enviar prueba": webhook.test firmado al instante', async () => {
    received.length = 0
    const res = await A.client.post<WebhookDelivery>(`/v1/webhook-endpoints/${epA.id}/test`)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ isTest: true, status: 'succeeded', responseStatus: 200 })
    expect(received).toHaveLength(1)
    const body = JSON.parse(received[0]?.body ?? '{}') as WebhookEvent
    expect(body).toMatchObject({ type: 'webhook.test', tenantId: A.tenantId })
    expect(
      verifySignature(
        epA.secret,
        String(received[0]?.headers['x-inmo-signature']),
        received[0]?.body ?? '',
      ),
    ).toBe(true)
  })

  it('rotar: secreto nuevo UNA vez; durante 24 h se firma con ambos', async () => {
    const rot = await A.client.post<WebhookEndpointCreated>(
      `/v1/webhook-endpoints/${epA.id}/rotate-secret`,
    )
    expect(rot.status).toBe(200)
    expect(rot.body.data.secret).not.toBe(epA.secret)
    received.length = 0
    await A.client.post(`/v1/webhook-endpoints/${epA.id}/test`)
    const req = received[0]
    if (!req) throw new Error('sin entrega')
    const sig = String(req.headers['x-inmo-signature'])
    expect(sig.split(',')).toHaveLength(3)
    expect(verifySignature(rot.body.data.secret, sig, req.body)).toBe(true)
    expect(verifySignature(epA.secret, sig, req.body)).toBe(true)
    // Pasadas 24 h solo firma el nuevo.
    t.clock.set(new Date(Date.now() + 25 * 3_600_000))
    received.length = 0
    await A.client.post(`/v1/webhook-endpoints/${epA.id}/test`)
    const late = received[0]
    if (!late) throw new Error('sin entrega')
    const sig2 = String(late.headers['x-inmo-signature'])
    expect(sig2.split(',')).toHaveLength(2)
    expect(
      verifySignature(epA.secret, sig2, late.body, Math.floor(t.clock.now().getTime() / 1000)),
    ).toBe(false)
    epA = { ...epA, secret: rot.body.data.secret }
    now()
  })
})

describe('reintentos, dead-letter y desactivación automática', () => {
  let failing: WebhookEndpointCreated

  it('500 → reintento con backoff → dead tras WEBHOOK_MAX_ATTEMPTS (3)', async () => {
    statusFor.set('/falla', 500)
    const res = await A.client.post<WebhookEndpointCreated>('/v1/webhook-endpoints', {
      url: `${BASE}/falla`,
      events: ['lead.created'],
    })
    failing = res.body.data
    await A.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })
    await drain()
    let [d] = (await deliveriesOf(A.client, failing.id)).body.data.items
    expect(d).toMatchObject({ status: 'retrying', attempts: 1, responseStatus: 500 })
    expect(d?.lastError).toBe('El destino respondió HTTP 500')
    const next = new Date(d?.nextAttemptAt ?? 0).getTime()
    expect(next - Date.now()).toBeGreaterThan(40_000) // ~1 min
    // Antes del backoff no se reintenta.
    expect((await dispatchWebhookDeliveries(t.deps, { tenantIds: mine() })).retrying).toBe(0)
    for (const attempts of [2, 3]) {
      t.clock.advance(24 * 3_600_000)
      await dispatchWebhookDeliveries(t.deps, { tenantIds: mine() })
      ;[d] = (await deliveriesOf(A.client, failing.id)).body.data.items
      expect(d?.attempts).toBe(attempts)
    }
    expect(d).toMatchObject({ status: 'dead', nextAttemptAt: null })
    const ep = await A.client.get<WebhookEndpoint>(`/v1/webhook-endpoints/${failing.id}`)
    expect(ep.body.data).toMatchObject({ status: 'active', consecutiveFailures: 3 })
    // Los demás endpoints no se afectan.
    const okEp = await A.client.get<WebhookEndpoint>(`/v1/webhook-endpoints/${epA.id}`)
    expect(okEp.body.data.consecutiveFailures).toBe(0)
  })

  it('tras 5 fallos seguidos se desactiva, sus pendientes pasan a dead y se avisa al admin', async () => {
    now()
    await A.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })
    await drain() // fallo 4
    t.clock.set(new Date(Date.now() + 48 * 3_600_000))
    await dispatchWebhookDeliveries(t.deps, { tenantIds: mine() }) // fallo 5 → desactiva
    const ep = await A.client.get<WebhookEndpoint>(`/v1/webhook-endpoints/${failing.id}`)
    expect(ep.body.data).toMatchObject({ status: 'disabled', disabledReason: 'failures' })
    const items = (await deliveriesOf(A.client, failing.id)).body.data.items
    expect(items.every((x) => x.status === 'dead')).toBe(true)
    // Eventos nuevos ya no generan entregas a este endpoint.
    now()
    await A.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })
    await drain()
    expect((await deliveriesOf(A.client, failing.id)).body.data.total).toBe(2)
    // Correo al admin (outbox `webhook.endpoint_disabled`).
    const mail = t.outbox.find((m) => m.to === A.email && m.subject.includes('desactivamos'))
    expect(mail?.text).toContain(`${BASE}/falla`)
    const [aud] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where entity_id = ${failing.id} and action = 'webhook_endpoint.auto_disabled'`
    expect(aud?.n).toBe(1)
    expect(t.outbox.some((m) => m.to === B.email && m.subject.includes('desactivamos'))).toBe(false)
  })

  it('reenviar desde el dead-letter: 409 desactivado; reactivar + reenviar → entregado', async () => {
    const [dead] = (await deliveriesOf(A.client, failing.id)).body.data.items
    if (!dead) throw new Error('sin entrega')
    const retry = `/v1/webhook-endpoints/${failing.id}/deliveries/${dead.id}/retry`
    expect((await A.client.post(retry)).status).toBe(409)
    statusFor.set('/falla', 204)
    const on = await A.client.patch<WebhookEndpoint>(`/v1/webhook-endpoints/${failing.id}`, {
      enabled: true,
    })
    expect(on.body.data).toMatchObject({ status: 'active', consecutiveFailures: 0 })
    const res = await A.client.post<WebhookDelivery>(retry)
    expect(res.body.data).toMatchObject({ status: 'pending', attempts: 0 })
    expect((await A.client.post(retry)).status).toBe(409) // ya en cola
    now()
    expect((await dispatchWebhookDeliveries(t.deps, { tenantIds: mine() })).succeeded).toBe(1)
    const [after] = (await deliveriesOf(A.client, failing.id)).body.data.items.filter(
      (x) => x.id === dead.id,
    )
    expect(after).toMatchObject({ status: 'succeeded', responseStatus: 204 })
  })

  it('SSRF en el ENVÍO: el DNS cambia a una IP privada → bloqueado sin conectar', async () => {
    const resolve = vi.spyOn(webhookNet, 'resolve')
    resolve.mockResolvedValue([{ address: '127.0.0.1', family: 4 }])
    const res = await A.client.post<WebhookEndpointCreated>('/v1/webhook-endpoints', {
      url: `http://receptor.ejemplo.com:${PORT}/dns`,
      events: ['lead.created'],
    })
    expect(res.status).toBe(201)
    // Con 127.0.0.1 (permitido en dev) la conexión va a la IP VALIDADA aunque el host sea otro.
    received.length = 0
    const okTest = await A.client.post<WebhookDelivery>(
      `/v1/webhook-endpoints/${res.body.data.id}/test`,
    )
    expect(okTest.body.data.status).toBe('succeeded')
    expect(received.map((r) => [r.path, r.headers.host])).toEqual([
      ['/dns', `receptor.ejemplo.com:${PORT}`],
    ])
    // Rebinding: ahora resuelve a la red interna / metadatos.
    for (const address of ['10.0.0.9', '169.254.169.254']) {
      resolve.mockResolvedValue([{ address, family: 4 }])
      received.length = 0
      const blocked = await A.client.post<WebhookDelivery>(
        `/v1/webhook-endpoints/${res.body.data.id}/test`,
      )
      expect(blocked.body.data).toMatchObject({ status: 'dead', responseStatus: null })
      expect(blocked.body.data.lastError).toContain('Destino bloqueado')
      expect(received).toHaveLength(0)
    }
    await A.client.del(`/v1/webhook-endpoints/${res.body.data.id}`)
  })
})

describe('retención', () => {
  it('a los N días se borra el cuerpo (no se puede reenviar) y luego el registro', async () => {
    t.clock.set(new Date(Date.now() + 8 * 24 * 3_600_000))
    const r = await purgeWebhookDeliveries(t.deps, { tenantIds: mine() })
    expect(r.payloads).toBeGreaterThan(0)
    const [d] = (await deliveriesOf(A.client, epA.id)).body.data.items
    expect(d?.payloadAvailable).toBe(false)
    const [{ n } = { n: -1 }] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.webhook_deliveries
      where endpoint_id = ${epA.id} and payload is not null`
    expect(n).toBe(0)
    expect(
      (await A.client.post(`/v1/webhook-endpoints/${epA.id}/deliveries/${d?.id}/retry`)).status,
    ).toBe(409)
    t.clock.set(new Date(Date.now() + 31 * 24 * 3_600_000))
    expect((await purgeWebhookDeliveries(t.deps, { tenantIds: mine() })).deleted).toBeGreaterThan(0)
    expect((await deliveriesOf(A.client, epA.id)).body.data.total).toBe(0)
    now()
  })

  it('borrar el endpoint elimina sus entregas (auditado)', async () => {
    const del = await A.client.del(`/v1/webhook-endpoints/${epA.id}`)
    expect(del.body.data).toEqual({ id: epA.id, deleted: true })
    expect((await A.client.get(`/v1/webhook-endpoints/${epA.id}`)).status).toBe(404)
  })
})
