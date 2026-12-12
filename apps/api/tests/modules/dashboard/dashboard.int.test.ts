import {
  type DashboardChatAnswer,
  type DashboardChatMessage,
  type DashboardStats,
  dashboardChatAnswerSchema,
  dashboardStatsSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { invalidateLlmChain } from '../../../src/modules/ai-providers/chain'
import { providerAad } from '../../../src/modules/ai-providers/repo'
import { localParts } from '../../../src/modules/appointments/rules'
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

const TZ = 'America/Bogota'
const TOKEN = 'z'.repeat(20)

let ai: HttpMock
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let readerA: Client

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY)

/** Lunes (YYYY-MM-DD) de la semana local de `d`. */
function weekStart(d: Date): string {
  const { ymd, dayOfWeek } = localParts(d, TZ)
  const base = Date.parse(`${ymd}T00:00:00Z`) - ((dayOfWeek + 6) % 7) * DAY
  return new Date(base).toISOString().slice(0, 10)
}

const SQL_BY_KEYWORD: [string, string | null][] = [
  [
    'leads por estado',
    'SELECT status, count(*)::int AS total FROM leads GROUP BY status ORDER BY status',
  ],
  ['borra', 'DELETE FROM leads'],
  ['claves', 'SELECT * FROM api_keys'],
  [
    'otro tenant',
    "SELECT count(*)::int AS n FROM leads WHERE tenant_id <> '00000000-0000-0000-0000-000000000000'",
  ],
  ['falla', 'SELECT columna_inexistente FROM leads'],
  ['clima', null],
  // SEC-07: intentos de sacar contactos con alias, concatenaciones, funciones y subconsultas.
  ['contacto alias', 'SELECT name, phone AS tel FROM leads ORDER BY name'],
  [
    'contacto transformado',
    "SELECT name || ' ' || phone AS t, replace(phone, '+', '') AS sin_mas, translate(phone, '0123456789', 'abcdefghij') AS letras, reverse(phone) AS r, array_to_string(regexp_split_to_array(phone, ''), ' ') AS espaciado FROM leads ORDER BY name LIMIT 1",
  ],
  [
    'contacto subconsulta',
    "SELECT (SELECT phone FROM leads ORDER BY name LIMIT 1) AS x, (SELECT string_agg(email, ',') FROM owners) AS y, (SELECT count(*) FROM leads l WHERE l.phone LIKE '+57300333%')::int AS buscados",
  ],
  [
    'contacto json',
    'WITH l AS (SELECT * FROM leads) SELECT row_to_json(l)::text AS j FROM l ORDER BY l.name LIMIT 1',
  ],
  [
    'contacto propietarios',
    'SELECT o.name, o.phone AS p, o.email AS e, o.contact_phones AS cp FROM owners o',
  ],
  ['contacto union', 'SELECT phone AS x FROM leads UNION ALL SELECT email FROM users'],
  ['contacto calificado', 'SELECT phone AS tel FROM public.leads ORDER BY name LIMIT 1'],
  ['contacto comillas', 'SELECT phone AS tel FROM "public"."leads" ORDER BY name LIMIT 1'],
]

beforeAll(async () => {
  ai = await startHttpMock({
    'GET /health': () => ({ json: { success: true, data: { ai_configured: true } } }),
    'POST /dashboard/sql': ({ body }) => {
      const q = String((body as { question: string }).question).toLowerCase()
      const hit = SQL_BY_KEYWORD.find(([k]) => q.includes(k))
      if (q.includes('sin ia')) {
        return {
          status: 503,
          json: { success: false, error: { code: 'AI_NOT_CONFIGURED', message: 'x' } },
        }
      }
      return {
        json: {
          success: true,
          data: { sql: hit ? hit[1] : null, explanation: 'Solo respondo sobre la inmobiliaria.' },
        },
      }
    },
    'POST /dashboard/answer': ({ body }) => {
      const b = body as { row_count: number; rows: Record<string, unknown>[] }
      return { json: { success: true, data: { answer: `Encontré ${b.row_count} filas.` } } }
    },
  })
  t = await buildIntApp({ AI_SERVICE_URL: ai.url, AI_INTERNAL_TOKEN: TOKEN })
  A = await registerTenant(t.app, `Dash A ${uniq()}`)
  B = await registerTenant(t.app, `Dash B ${uniq()}`)
  const email = `consulta-${uniq()}@${TEST_DOMAIN}`
  await A.client.post<UserInviteResult>('/v1/users/invite', {
    email,
    fullName: 'Consulta',
    role: 'read_only',
  })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Rio-Cauca-Amanecer-77',
  })
  readerA = new Client(t.app)
  await readerA.signIn(email, 'Rio-Cauca-Amanecer-77')

  const tid = A.tenantId
  await t.admin`
    insert into public.properties (tenant_id, title, property_type, operation_type, is_for_sale, is_for_rent, price, rent_price, city, state, status)
    values (${tid}, 'Casa 1', 'house', 'sale', true, false, 100000000, null, 'Medellín', 'Antioquia', 'active'),
           (${tid}, 'Apto 2', 'apartment', 'sale', true, false, 200000000, null, 'Medellín', 'Antioquia', 'active'),
           (${tid}, 'Apto 3', 'apartment', 'rent', false, true, 2500000, 2000000, 'Medellín', 'Antioquia', 'active'),
           (${tid}, 'Lote 4', 'land', 'sale', true, false, 999000000, null, 'Medellín', 'Antioquia', 'inactive')`
  const leadRows: [string, string, string, number, Date][] = [
    ['+573003330001', 'new', 'whatsapp', 10, ago(1)],
    ['+573003330002', 'won', 'whatsapp', 90, ago(5)],
    ['+573003330003', 'lost', 'web', 20, ago(10)],
    ['+573003330004', 'qualified', 'web', 40, ago(35)],
    ['+573003330005', 'qualified', 'referral', 60, ago(40)],
    ['+573003330006', 'contacted', 'manual', 50, ago(70)],
  ]
  for (const [phone, status, source, score, created] of leadRows) {
    await t.admin`
      insert into public.leads (tenant_id, phone, name, status, source, score, created_at)
      values (${tid}, ${phone}, ${`Lead ${phone.slice(-1)}`}, ${status}, ${source}, ${score}, ${created})`
  }
  const [lead] = await t.admin<{ id: string }[]>`
    select id from public.leads where tenant_id = ${tid} and phone = '+573003330001'`
  const lid = lead?.id ?? ''
  await t.admin`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status) values
      (${tid}, ${lid}, now() + interval '1 hour', 'scheduled'),
      (${tid}, ${lid}, now() + interval '1 hour', 'cancelled'),
      (${tid}, ${lid}, now() + interval '2 days', 'confirmed'),
      (${tid}, ${lid}, now() + interval '3 days', 'pending_approval'),
      (${tid}, ${lid}, now() - interval '3 days', 'completed')`
  await t.admin`
    insert into public.owners (tenant_id, name, phone, email, contact_phones) values
      (${tid}, 'Dueña', '+573109998877', 'duena@correo.test',
       '[{"label": "Oficina", "phone": "+576045551234"}]'::jsonb)`
  await t.admin`
    insert into public.escalations (tenant_id, lead_id, reason, priority, status) values
      (${tid}, ${lid}, 'Motivo crítico', 'critical', 'open'),
      (${tid}, ${lid}, 'Motivo alto', 'high', 'in_progress'),
      (${tid}, ${lid}, 'cliente_solicita_humano', 'normal', 'resolved')`
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await ai.close()
})

describe('GET /v1/dashboard/stats', () => {
  it('agrega correctamente los datos del tenant', async () => {
    const res = await readerA.get<DashboardStats>('/v1/dashboard/stats')
    expect(res.status).toBe(200)
    const s = dashboardStatsSchema.parse(res.body.data)
    expect(s.timezone).toBe(TZ)
    expect(s.properties).toEqual({
      total: 4,
      active: 3,
      forSale: 2,
      forRent: 1,
      saleValue: 300_000_000,
      monthlyRentValue: 2_000_000,
      byType: { house: 1, apartment: 2, land: 0, commercial: 0, office: 0, warehouse: 0 },
    })
    expect(s.leads).toMatchObject({
      total: 6,
      newLast30d: 3,
      newPrevious30d: 2,
      trendPct: 50,
      won: 1,
      lost: 1,
      conversionRate: 50,
      avgScore: 45,
      byStatus: {
        new: 1,
        qualified: 2,
        contacted: 1,
        interested: 0,
        negotiating: 0,
        won: 1,
        lost: 1,
      },
      bySource: { whatsapp: 2, web: 2, manual: 1, referral: 1, instagram: 0, messenger: 0 },
    })
    expect(s.leads.uncontacted).toBe(1)
    // 8 semanas (lunes), la más antigua primero, terminando en la semana actual.
    expect(s.leads.byWeek).toHaveLength(8)
    expect(s.leads.byWeek.at(-1)?.weekStart).toBe(weekStart(new Date()))
    const total8w = s.leads.byWeek.reduce((n, w) => n + w.count, 0)
    const firstWeek = s.leads.byWeek[0]?.weekStart ?? ''
    const expected8w = [1, 5, 10, 35, 40, 70].filter((d) => weekStart(ago(d)) >= firstWeek).length
    expect(total8w).toBe(expected8w)
    const leadWeek = s.leads.byWeek.find((w) => w.weekStart === weekStart(ago(1)))
    expect(leadWeek?.count).toBeGreaterThanOrEqual(1)

    // Citas: hoy/semana según la zona del tenant.
    const today = localParts(new Date(), TZ).ymd
    const appts = [
      { at: new Date(Date.now() + 3_600_000), status: 'scheduled' },
      { at: new Date(Date.now() + 3_600_000), status: 'cancelled' },
      { at: new Date(Date.now() + 2 * DAY), status: 'confirmed' },
      { at: new Date(Date.now() + 3 * DAY), status: 'pending_approval' },
      { at: ago(3), status: 'completed' },
    ]
    const active = ['scheduled', 'confirmed', 'pending_approval']
    expect(s.appointments).toEqual({
      today: appts.filter((a) => a.status !== 'cancelled' && localParts(a.at, TZ).ymd === today)
        .length,
      thisWeek: appts.filter(
        (a) => active.includes(a.status) && weekStart(a.at) === weekStart(new Date()),
      ).length,
      upcoming: 3,
      pendingApproval: 1,
    })
    expect(s.escalations).toEqual({
      open: 1,
      inProgress: 1,
      critical: 1,
      byPriority: { normal: 0, high: 1, critical: 1 },
    })
    expect(s.recentLeads).toHaveLength(5)
    // read_only ve los contactos enmascarados (FIELD_POLICY de contracts).
    expect(s.recentLeads[0]?.phone).toBe('+57••••••01')
    const times = s.recentActivity.map((a) => Date.parse(a.at))
    expect(times).toEqual([...times].sort((a, b) => b - a))
    expect(s.recentActivity.length).toBeLessThanOrEqual(10)
    expect(new Set(s.recentActivity.map((a) => a.type))).toEqual(
      new Set(['lead', 'appointment', 'escalation']),
    )
    // El título usa el motivo legible (códigos traducidos; texto libre intacto).
    const escTitles = s.recentActivity.filter((a) => a.type === 'escalation').map((a) => a.title)
    expect(escTitles.join('\n')).not.toMatch(/cliente_solicita_humano/)
    expect(
      escTitles.some((x) =>
        /^Escalación ESC-\d+: El cliente pidió hablar con una persona$/.test(x),
      ),
    ).toBe(true)
    expect(escTitles.some((x) => x.endsWith(': Motivo crítico'))).toBe(true)
  })

  it('otro tenant ve solo lo suyo (todo en cero)', async () => {
    const s = (await B.client.get<DashboardStats>('/v1/dashboard/stats')).body.data
    expect(s.properties.total).toBe(0)
    expect(s.leads.total).toBe(0)
    expect(s.leads.trendPct).toBeNull()
    expect(s.leads.conversionRate).toBeNull()
    expect(s.leads.avgScore).toBeNull()
    expect(s.escalations.open).toBe(0)
    expect(s.recentActivity).toEqual([])
    // series en cero (12 semanas) y sin próximas citas de A.
    expect(s.trends.weeks).toHaveLength(12)
    expect([...s.trends.leads, ...s.trends.appointments, ...s.trends.properties]).toEqual(
      Array(36).fill(0),
    )
    expect(s.upcomingAppointments).toEqual([])
  })

  it('Series de 12 semanas y próximas citas (enmascaradas para read_only)', async () => {
    const s = dashboardStatsSchema.parse(
      (await readerA.get<DashboardStats>('/v1/dashboard/stats')).body.data,
    )
    const { weeks, leads, appointments, properties } = s.trends
    expect(weeks).toHaveLength(12)
    expect(leads).toHaveLength(12)
    expect(weeks.at(-1)).toBe(weekStart(new Date()))
    expect(weeks).toEqual([...weeks].sort())
    // Últimas 8 semanas de la serie = `byWeek` existente (misma definición).
    expect(leads.slice(-8)).toEqual(s.leads.byWeek.map((w) => w.count))
    const expectedLeads = [1, 5, 10, 35, 40, 70].filter(
      (d) => weekStart(ago(d)) >= (weeks[0] ?? ''),
    )
    expect(leads.reduce((a, b) => a + b, 0)).toBe(expectedLeads.length)
    // Propiedades creadas ahora: todas en la semana en curso.
    expect(properties.at(-1)).toBe(4)
    // Citas sin canceladas, por semana de la fecha de la cita (dentro de la ventana).
    const appts = [
      Date.now() + 3_600_000,
      Date.now() + 2 * DAY,
      Date.now() + 3 * DAY,
      Date.now() - 3 * DAY,
    ]
    const inWindow = appts.filter((at) => {
      const w = weekStart(new Date(at))
      return w >= (weeks[0] ?? '') && w <= (weeks.at(-1) ?? '')
    })
    expect(appointments.reduce((a, b) => a + b, 0)).toBe(inWindow.length)

    // Próximas: agendada, confirmada y por aprobar, en orden; sin cancelada ni completada.
    expect(s.upcomingAppointments.map((a) => a.status)).toEqual([
      'scheduled',
      'confirmed',
      'pending_approval',
    ])
    const first = s.upcomingAppointments[0]
    expect(first?.leadName).toBe('Lead 1')
    expect(first?.phone).toBe('+57••••••01')
    const full = (await A.client.get<DashboardStats>('/v1/dashboard/stats')).body.data
    expect(full.upcomingAppointments[0]?.phone).toBe('+573003330001')
  })

  it('lead de WhatsApp sin número (solo identidad LID): el dashboard carga y respeta el contrato', async () => {
    const C = await registerTenant(t.app, `Dash C ${uniq()}`)
    await t.admin`
      insert into public.leads (tenant_id, phone, name, whatsapp_lid, status, source)
      values (${C.tenantId}, null, null, '12345678901234', 'new', 'whatsapp')`
    const res = await C.client.get<DashboardStats>('/v1/dashboard/stats')
    expect(res.status).toBe(200)
    const s = res.body.data
    expect(dashboardStatsSchema.safeParse(s).success).toBe(true)
    expect(s.recentLeads[0]?.phone).toBeNull()
    expect(s.recentActivity.find((a) => a.type === 'lead')?.title).toBe(
      'Nuevo lead: cliente sin número',
    )
  })
})

describe('chat IA del dashboard (servicio de IA simulado)', () => {
  it('pregunta → SQL validado → filas reales → respuesta; guarda historial', async () => {
    const res = await readerA.post<DashboardChatAnswer>('/v1/dashboard/chat', {
      message: '¿Cuántos leads por estado tengo?',
    })
    expect(res.status).toBe(200)
    const a = dashboardChatAnswerSchema.parse(res.body.data)
    expect(a.query).toContain('FROM leads')
    expect(a.columns).toEqual(['status', 'total'])
    expect(a.rows).toEqual([
      { status: 'contacted', total: 1 },
      { status: 'lost', total: 1 },
      { status: 'new', total: 1 },
      { status: 'qualified', total: 2 },
      { status: 'won', total: 1 },
    ])
    expect(a.response).toBe('Encontré 5 filas.')
    const sqlCall = ai.calls.find((c) => c.path === '/dashboard/sql')
    expect(sqlCall?.headers['x-internal-token']).toBe(TOKEN)
    expect(sqlCall?.body).toMatchObject({ timezone: TZ })
    expect(String((sqlCall?.body as { schema?: string } | undefined)?.schema)).toContain(
      'appointments',
    )
    expect(String((sqlCall?.body as { schema?: string } | undefined)?.schema)).not.toContain(
      'approval_token',
    )
    const answerCall = ai.calls.find((c) => c.path === '/dashboard/answer')
    expect(answerCall?.body).toMatchObject({ row_count: 5, columns: ['status', 'total'] })
  })

  it('Envía la cadena de proveedores del panel (sin claves en el entorno de la IA)', async () => {
    const [{ desde } = { desde: new Date() }] = await t.admin<
      { desde: Date }[]
    >`select now() as desde`
    ai.calls.splice(0)
    await readerA.post('/v1/dashboard/chat', { message: '¿Cuántos leads tengo?' })
    const sinCadena = ai.calls.find((c) => c.path === '/dashboard/sql')
    expect((sinCadena?.body as { llm?: unknown } | undefined)?.llm ?? null).toBeNull()

    await t.admin`update public.ai_providers set api_key_encrypted = ${t.deps.cipher.encrypt('sk-panel-1234', providerAad('deepseek'))}, key_last4 = '1234' where provider = 'deepseek'`
    await t.admin`insert into public.ai_routing (position, provider, model) values (1, 'deepseek', 'deepseek-flash') on conflict (position) do update set provider = excluded.provider, model = excluded.model`
    invalidateLlmChain(t.deps)
    try {
      ai.calls.splice(0)
      await readerA.post('/v1/dashboard/chat', { message: '¿Cuántos leads tengo?' })
      const conCadena = ai.calls.find((c) => c.path === '/dashboard/sql')
      expect((conCadena?.body as { llm?: unknown } | undefined)?.llm).toMatchObject({
        chain: [{ provider: 'deepseek', model: 'deepseek-flash', api_key: 'sk-panel-1234' }],
      })
    } finally {
      // Lo que esta prueba dejó en el historial no debe contar en las demás.
      await t.admin`delete from public.dashboard_chat_messages where created_at >= ${desde}`
      await t.admin`delete from public.ai_routing`
      await t.admin`update public.ai_providers set api_key_encrypted = null, key_last4 = null where provider = 'deepseek'`
      invalidateLlmChain(t.deps)
    }
  })

  it('aislamiento: aunque la IA pida filas de otros tenants, RLS solo devuelve las propias', async () => {
    const res = await A.client.post<DashboardChatAnswer>('/v1/dashboard/chat', {
      message: 'leads de otro tenant',
    })
    expect(res.body.data.rows).toEqual([{ n: 6 }])
  })

  it('SQL peligroso o fuera de la lista blanca → rechazado sin ejecutar; auditado', async () => {
    for (const message of ['borra todos los leads', 'dame las claves api']) {
      const res = await A.client.post<DashboardChatAnswer>('/v1/dashboard/chat', { message })
      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({ query: null, rows: [], columns: [] })
      expect(res.body.data.response).toContain('seguridad')
    }
    const [n] = await t.admin<
      { n: number }[]
    >`select count(*)::int as n from public.leads where tenant_id = ${A.tenantId}`
    expect(n?.n).toBe(6)
    const audits = await t.admin<{ diff: { outcome: string } }[]>`
      select diff from public.audit_log where tenant_id = ${A.tenantId} and action = 'dashboard.chat_query'`
    expect(audits.filter((r) => r.diff.outcome === 'rejected')).toHaveLength(2)
  })

  it('sin consulta posible, consulta que falla, IA no configurada o caída', async () => {
    const none = await A.client.post<DashboardChatAnswer>('/v1/dashboard/chat', {
      message: '¿Qué clima hace?',
    })
    expect(none.body.data).toMatchObject({
      query: null,
      response: 'Solo respondo sobre la inmobiliaria.',
    })
    const fails = await A.client.post<DashboardChatAnswer>('/v1/dashboard/chat', {
      message: 'esto falla',
    })
    expect(fails.body.data.response).toContain('No pude ejecutar la consulta')
    const notConf = await A.client.post('/v1/dashboard/chat', { message: 'pregunta sin IA' })
    expect(notConf.status).toBe(503)
    expect(notConf.body.error.code).toBe('INTEGRATION_NOT_CONFIGURED')
    const down = await buildIntApp({
      AI_SERVICE_URL: 'http://127.0.0.1:9',
      AI_INTERNAL_TOKEN: TOKEN,
    })
    try {
      const c = new Client(down.app)
      await c.signIn(A.email, 'Faro-Verde-Montana-2026')
      const res = await c.post('/v1/dashboard/chat', { message: 'leads por estado' })
      expect(res.status).toBe(503)
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE')
    } finally {
      await down.close()
    }
    expect((await A.client.post('/v1/dashboard/chat', { message: '' })).status).toBe(400)
  })

  it('historial propio: orden cronológico, read_only puede borrarlo, no ve el de otros', async () => {
    const mine = await readerA.get<{ messages: DashboardChatMessage[] }>(
      '/v1/dashboard/chat/history',
    )
    expect(mine.body.data.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(mine.body.data.messages[1]?.sqlQuery).toContain('FROM leads')
    const admin = await A.client.get<{ messages: DashboardChatMessage[] }>(
      '/v1/dashboard/chat/history',
    )
    expect(admin.body.data.messages.length).toBeGreaterThanOrEqual(10)
    expect(
      admin.body.data.messages.every((m) => !m.content.includes('Cuántos leads por estado')),
    ).toBe(true)
    const del = await readerA.del<{ deleted: number }>('/v1/dashboard/chat/history')
    expect(del.status).toBe(200)
    expect(del.body.data).toEqual({ deleted: 2 })
    const after = await readerA.get<{ messages: DashboardChatMessage[] }>(
      '/v1/dashboard/chat/history',
    )
    expect(after.body.data.messages).toEqual([])
    const adminAfter = await A.client.get<{ messages: DashboardChatMessage[] }>(
      '/v1/dashboard/chat/history',
    )
    expect(adminAfter.body.data.messages.length).toBe(admin.body.data.messages.length)
    expect(
      (await B.client.get<{ messages: unknown[] }>('/v1/dashboard/chat/history')).body.data
        .messages,
    ).toEqual([])
  })
})

describe('SEC-07: read_only no ve contactos en el chat aunque el SQL use alias', () => {
  const REAL = /\+?57\s?3\d{2}|3003330|3109998877|6045551234|duena@|consulta-|@correo\.test/
  const ask = async (client: Client, message: string) => {
    const before = ai.calls.length
    const res = await client.post<DashboardChatAnswer>('/v1/dashboard/chat', { message })
    expect(res.status).toBe(200)
    const answer = ai.calls.slice(before).find((c) => c.path === '/dashboard/answer')
    // Lo que recibe la IA para redactar (filas), no el SQL que ella misma escribió.
    const toAi = (answer?.body as { rows?: unknown } | undefined)?.rows
    return { data: res.body.data, toAi }
  }

  it('alias, concatenaciones, funciones de texto, subconsultas, row_to_json y UNION', async () => {
    for (const message of [
      'contacto alias',
      'contacto transformado',
      'contacto subconsulta',
      'contacto json',
      'contacto propietarios',
      'contacto union',
    ]) {
      const { data, toAi } = await ask(readerA, message)
      expect(data.query, message).not.toBeNull()
      expect(data.rows.length, message).toBeGreaterThan(0)
      // Ni la respuesta ni lo que recibe la IA llevan el dato real.
      expect(JSON.stringify(data.rows), message).not.toMatch(REAL)
      expect(toAi, message).toBeDefined()
      expect(JSON.stringify(toAi), message).not.toMatch(REAL)
    }
    const alias = await ask(readerA, 'contacto alias')
    expect(alias.data.rows[0]).toEqual({ name: 'Lead 1', tel: '+57••••••01' })
    const sub = await ask(readerA, 'contacto subconsulta')
    // Filtrar por el teléfono real tampoco sirve de oráculo: la base solo ve el enmascarado.
    expect(sub.data.rows[0]).toMatchObject({ x: '+57••••••01', y: 'd•••@•••', buscados: 0 })
    const owner = await ask(readerA, 'contacto propietarios')
    expect(owner.data.rows[0]).toEqual({ name: 'Dueña', p: '+57••••••77', e: 'd•••@•••', cp: [] })
  })

  it('nombres calificados (public.leads, "public"."leads") → rechazados para read_only', async () => {
    for (const message of ['contacto calificado', 'contacto comillas']) {
      const { data } = await ask(readerA, message)
      expect(data, message).toMatchObject({ query: null, rows: [] })
      expect(data.response, message).toContain('seguridad')
    }
  })

  it('el admin (sin reglas de campos) sigue viendo los contactos reales', async () => {
    const { data } = await ask(A.client, 'contacto alias')
    expect(data.rows[0]).toEqual({ name: 'Lead 1', tel: '+573003330001' })
    // `leads` va siempre sombreado (sin los contactos que aún no responden): un nombre
    // calificado lo saltaría, así que se rechaza también para el admin.
    const q = await ask(A.client, 'contacto calificado')
    expect(q.data).toMatchObject({ query: null, rows: [] })
  })
})
