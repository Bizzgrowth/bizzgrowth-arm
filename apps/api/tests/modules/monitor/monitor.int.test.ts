import {
  type MonitorChatResult,
  monitorChatResultSchema,
  type ProcessLog,
  type TestRun,
  type ToolHealth,
  toolHealthSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { verifyTurnToken } from '../../../src/modules/messaging/turn-token'
import { type HttpMock, startHttpMock } from '../../support/http-mock'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

const SERVICE_KEY = 'm'.repeat(40)
let ai: HttpMock
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

async function invite(role: 'agent' | 'read_only') {
  const email = `${role}-${uniq()}@${TEST_DOMAIN}`
  await A.client.post<UserInviteResult>('/v1/users/invite', { email, fullName: role, role })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Usuario123ok',
  })
  const c = new Client(t.app)
  await c.signIn(email, 'Usuario123ok')
  return c
}

type Logs = { items: ProcessLog[]; hasMore: boolean }

beforeAll(async () => {
  ai = await startHttpMock({
    'GET /health': () => ({ json: { success: true, data: { ai_configured: true } } }),
  })
  t = await buildIntApp({ AI_SERVICE_URL: ai.url, API_SERVICE_KEY: SERVICE_KEY })
  A = await registerTenant(t.app, `Monitor A ${uniq()}`)
  B = await registerTenant(t.app, `Monitor B ${uniq()}`)
  const a = A.tenantId
  await t.admin`
    insert into public.monitor_process_logs (tenant_id, phone, step, status, duration_ms, details, logged_at) values
      (${a}, '+573004440001', 'received', 'ok', 5, null, now() - interval '3 minutes'),
      (${a}, '+573004440001', 'agent_done', 'ok', 1200, null, now() - interval '2 minutes'),
      (${a}, '+573004440001', 'send_whatsapp', 'error', 300, ${t.admin.json({ error: 'timeout de Evolution' })}, now() - interval '1 minute'),
      (${a}, '+573004440002', 'received', 'ok', 7, null, now() - interval '2 days'),
      (${B.tenantId}, '+573004449999', 'received', 'ok', 3, null, now())`
  await t.admin`
    insert into public.monitor_test_runs (tenant_id, status, triggered_by, total_tests, passed_tests, failed_tests)
    values (${a}, 'passed', 'manual', 4, 4, 0), (${B.tenantId}, 'failed', 'cron', 4, 2, 2)`
  await t.admin`
    insert into public.pending_messages (tenant_id, phone, phone_raw, instance, role, content, failure_type, status)
    values (${a}, '+573004440001', '573004440001', 'inst', 'assistant', 'hola', 'send_whatsapp', 'pending'),
           (${a}, '+573004440001', '573004440001', 'inst', 'assistant', 'hola 2', 'send_whatsapp', 'dead')`
  await t.admin`
    insert into public.outbox_events (tenant_id, type, payload, attempts, last_error)
    values (${a}, 'escalation.created', '{}', 0, null), (${a}, 'appointment.created', '{}', 2, 'falló')`
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await ai.close()
})

describe('permisos', () => {
  it('solo admin: para agente y read_only el monitor no existe (404 genérico)', async () => {
    const agent = await invite('agent')
    const reader = await invite('read_only')
    for (const path of [
      '/v1/monitor/process-logs',
      '/v1/monitor/test-runs',
      '/v1/monitor/tool-health',
    ]) {
      expect((await agent.get(path)).status).toBe(404)
      expect((await reader.get(path)).status).toBe(404)
      expect((await A.client.get(path)).status).toBe(200)
    }
    // Chat de prueba (5.7): también solo admin.
    expect((await agent.post('/v1/monitor/chat', { message: 'hola' })).status).toBe(404)
    expect((await reader.post('/v1/monitor/chat/reset', { phone: '+test_dashboard' })).status).toBe(
      404,
    )
  })
})

describe('logs y corridas (limitados al tenant)', () => {
  it('lista logs del tenant con filtros y paginación', async () => {
    const all = await A.client.get<Logs>('/v1/monitor/process-logs')
    expect(all.body.data.items).toHaveLength(4)
    expect(all.body.data.items.every((l) => l.phone !== '+573004449999')).toBe(true)
    expect(all.body.data.items[0]?.step).toBe('send_whatsapp')
    expect(all.body.data.items[0]?.details).toEqual({ error: 'timeout de Evolution' })
    const byPhone = await A.client.get<Logs>('/v1/monitor/process-logs?phone=4440002')
    expect(byPhone.body.data.items).toHaveLength(1)
    const errors = await A.client.get<Logs>('/v1/monitor/process-logs?status=error')
    expect(errors.body.data.items.map((l) => l.step)).toEqual(['send_whatsapp'])
    const recent = await A.client.get<Logs>(
      `/v1/monitor/process-logs?from=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}&step=received`,
    )
    expect(recent.body.data.items).toHaveLength(1)
    const p1 = await A.client.get<Logs>('/v1/monitor/process-logs?limit=3')
    expect(p1.body.data).toMatchObject({ hasMore: true })
    const p2 = await A.client.get<Logs>('/v1/monitor/process-logs?limit=3&page=2')
    expect(p2.body.data.items).toHaveLength(1)
    expect(p2.body.data.hasMore).toBe(false)
    expect((await A.client.get('/v1/monitor/process-logs?step=inventado')).status).toBe(400)
    const b = await B.client.get<Logs>('/v1/monitor/process-logs')
    expect(b.body.data.items.map((l) => l.phone)).toEqual(['+573004449999'])
  })

  it('corridas de prueba del tenant', async () => {
    const res = await A.client.get<{ items: TestRun[] }>('/v1/monitor/test-runs')
    expect(res.body.data.items).toHaveLength(1)
    expect(res.body.data.items[0]).toMatchObject({ status: 'passed', totalTests: 4 })
  })

  it('un valor de texto libre fuera del contrato sale como null (7.6)', async () => {
    const [row] = await t.admin`
      insert into public.monitor_test_runs (tenant_id, started_at, status, triggered_by)
      values (${A.tenantId}, now() + interval '1 minute', 'otro', 'seed') returning id`
    try {
      const res = await A.client.get<{ items: TestRun[] }>('/v1/monitor/test-runs?limit=1')
      expect(res.body.data.items[0]).toMatchObject({ id: row?.id, status: null, triggeredBy: null })
    } finally {
      await t.admin`delete from public.monitor_test_runs where id = ${row?.id}`
    }
  })
})

describe('chat de prueba con el agente (5.7)', () => {
  it('conversa con el mismo agente sin WhatsApp, acumula historial y se reinicia', async () => {
    let turn = 0
    ai.on('POST /agent/run', (call) => {
      turn += 1
      const body = call.body as {
        tenant: { id: string; bot_prompt: string | null }
        lead: unknown
        conversation: { messages: { role: string; content: string }[] }
        inbound: { text: string; phone: string }
      }
      return {
        json: {
          success: true,
          data: {
            reply_text: `Respuesta ${turn} a ${body.inbound.text} (historial ${body.conversation.messages.length})`,
            media:
              turn === 1 ? [{ property_id: 'p1', urls: ['/media/a.webp'], type: 'image' }] : [],
            actions_performed: ['buscar_propiedades'],
            escalated: false,
            context_update: { shown_property_ids: ['p1'] },
            usage: null,
            tool_trace: [
              { name: 'buscar_propiedades', success: true },
              { name: 'actualizar_lead', success: false },
            ],
            skipped_reason: null,
            fallback: false,
          },
        },
      }
    })
    const first = await A.client.post<MonitorChatResult>('/v1/monitor/chat', {
      message: 'Busco apartamento',
    })
    expect(first.status).toBe(200)
    const r1 = monitorChatResultSchema.parse(first.body.data)
    expect(r1).toMatchObject({
      response: 'Respuesta 1 a Busco apartamento (historial 0)',
      toolsUsed: ['buscar_propiedades', 'actualizar_lead'],
      toolsOk: 1,
      toolsFail: 1,
      historyCount: 2,
      leadId: null,
    })
    expect(r1.media[0]).toMatchObject({ mediaType: 'image', caption: null })
    expect(r1.media[0]?.url).toMatch(/^https?:\/\/.+\/media\/a\.webp$/)
    const sent = ai.calls.filter((c) => c.path === '/agent/run').at(-1)?.body as {
      tenant: { id: string }
      lead: { id: string; phone: string | null } | null
      inbound: { phone: string }
      assistant_config?: { version: { mode: string } }
    }
    expect(sent.tenant.id).toBe(A.tenantId)
    // misma construcción que producción con la versión publicada y un lead FICTICIO.
    expect(sent.lead?.phone).toBeNull()
    expect(sent.assistant_config?.version.mode).toBe('default')
    expect(sent.inbound.phone).toBe('+test_dashboard')

    const second = await A.client.post<MonitorChatResult>('/v1/monitor/chat', {
      message: 'En Laureles',
    })
    expect(second.body.data.response).toBe('Respuesta 2 a En Laureles (historial 2)')
    // Otro teléfono de prueba y otro tenant tienen su propio historial.
    const other = await A.client.post<MonitorChatResult>('/v1/monitor/chat', {
      message: 'Hola',
      phone: '+test_session_1',
    })
    expect(other.body.data.historyCount).toBe(2)
    const b = await B.client.post<MonitorChatResult>('/v1/monitor/chat', { message: 'Hola' })
    expect(b.body.data.historyCount).toBe(2)

    expect(
      (await A.client.post('/v1/monitor/chat/reset', { phone: '+test_dashboard' })).body.data,
    ).toEqual({ reset: true })
    const after = await A.client.post<MonitorChatResult>('/v1/monitor/chat', {
      message: 'De nuevo',
    })
    expect(after.body.data.response).toMatch(/\(historial 0\)$/)
    // Nada se guardó en el CRM.
    const [n] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.leads
      where tenant_id = ${A.tenantId} and phone like '+test%'`
    expect(n?.n).toBe(0)
  })

  it('validación e IA sin configurar', async () => {
    expect((await A.client.post('/v1/monitor/chat', { message: '' })).status).toBe(400)
    expect(
      (await A.client.post('/v1/monitor/chat', { message: 'x', phone: '+573001112233' })).status,
    ).toBe(400)
    ai.on('POST /agent/run', () => ({
      status: 503,
      json: {
        success: false,
        error: { code: 'AI_NOT_CONFIGURED', message: 'Falta GOOGLE_API_KEY' },
      },
    }))
    const res = await A.client.post('/v1/monitor/chat', { message: 'hola' })
    expect(res.status).toBe(503)
    expect(res.body.error.code).toBe('INTEGRATION_NOT_CONFIGURED')
  })

  it('SEC-27: turno de PRUEBA con lead ficticio; la pasarela simula y no deja nada', async () => {
    const reply = { reply_text: 'ok', media: [], actions_performed: [], escalated: false }
    ai.on('POST /agent/run', () => ({ json: { success: true, data: reply } }))
    await A.client.post('/v1/monitor/chat/reset', { phone: '+test_dashboard' })
    await A.client.post('/v1/monitor/chat', { message: 'hola' })
    await A.client.post('/v1/monitor/chat', { message: 'otra vez' })
    const runs = ai.calls.filter((c) => c.path === '/agent/run').slice(-2)
    const tokens = runs.map((c) => String((c.body as { turn_token?: unknown }).turn_token))
    const scopes = tokens.map((tok) =>
      verifyTurnToken(t.deps.env.APP_ENCRYPTION_KEY, tok, new Date()),
    )
    const [s1, s2] = scopes
    expect(s1).toMatchObject({ tenantId: A.tenantId, phone: '+test_dashboard', mode: 'test' })
    // Misma sesión → mismo lead ficticio; y ese lead no existe en la base.
    expect(s2?.leadId).toBe(s1?.leadId)
    const [exists] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.leads where id = ${s1?.leadId ?? ''}`
    expect(exists?.n).toBe(0)

    const gw = (path: string, body: unknown, turn?: string) =>
      t.app.request(`/internal/bot/${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SERVICE_KEY}`,
          'X-Tenant-Id': A.tenantId,
          'Content-Type': 'application/json',
          ...(turn ? { 'X-Bot-Turn': turn } : {}),
        },
        body: JSON.stringify(body),
      })
    const turn = tokens[1]
    const lead = { tenant_id: A.tenantId, phone: '+test_dashboard', name: 'Prueba' }
    expect((await gw('update-lead', lead)).status).toBe(403)
    // En modo prueba la escritura se ejecuta y se DESHACE (`simulated: true`).
    const esc = { tenant_id: A.tenantId, reason: 'Quiere hablar con alguien' }
    const escRes = await gw('create-escalation', esc, turn)
    expect(escRes.status).toBe(201)
    expect(((await escRes.json()) as { simulated?: boolean }).simulated).toBe(true)
    const hist = await gw('search-history', { tenant_id: A.tenantId, query: 'hola' }, turn)
    expect(hist.status).toBe(200)
    const [n] = await t.admin<{ leads: number; escalations: number }[]>`
      select (select count(*)::int from public.leads where tenant_id = ${A.tenantId}) as leads,
             (select count(*)::int from public.escalations where tenant_id = ${A.tenantId}) as escalations`
    expect(n).toEqual({ leads: 0, escalations: 0 })
  })
})

describe('salud de herramientas', () => {
  it('BD, IA, cola de reintentos, outbox, canales y pasos del pipeline', async () => {
    const res = await A.client.get<ToolHealth>('/v1/monitor/tool-health')
    expect(res.status).toBe(200)
    const h = toolHealthSchema.parse(res.body.data)
    expect(h.db.ok).toBe(true)
    expect(h.ai).toEqual({ reachable: true, configured: true })
    expect(h.pendingByStatus).toEqual({ pending: 1, dead: 1 })
    expect(h.pendingCount).toBe(1)
    expect(h.outbox).toMatchObject({ backlog: 2, failing: 1 })
    expect(h.outbox.oldestAt).not.toBeNull()
    expect(h.status).toBe('degraded')
    const send = h.tools.find((x) => x.tool === 'send_whatsapp')
    expect(send).toMatchObject({
      totalCalls: 1,
      errorCount: 1,
      successCount: 0,
      lastError: 'timeout de Evolution',
    })
    // El log de hace 2 días queda fuera de la ventana de 24 h.
    expect(h.tools.find((x) => x.tool === 'received')?.totalCalls).toBe(1)
  })

  it('otro tenant: sin backlog ni cola; IA caída → degradado', async () => {
    await ai.close()
    const res = await B.client.get<ToolHealth>('/v1/monitor/tool-health')
    expect(res.body.data).toMatchObject({
      pendingCount: 0,
      pendingByStatus: {},
      outbox: { backlog: 0, failing: 0, oldestAt: null },
      ai: { reachable: false },
      status: 'degraded',
    })
  })
})
