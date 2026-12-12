import {
  type BotPauseResult,
  type Conversation,
  conversationSchema,
  type LeadBoard,
  type LeadDetail,
  type LeadListItem,
  type LeadPropertyView,
  leadBoardSchema,
  leadDetailSchema,
  leadListItemSchema,
  leadPropertyViewSchema,
  type MessagePage,
  messagePageSchema,
  type Paginated,
  type PropertyDetail,
  paginatedSchema,
  type RealtimeEvent,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: { client: Client; id: string }
let readerA: Client

let seq = 0
const phone = () => `311${String(1_000_000 + Math.floor(Math.random() * 8_000_000) + seq++)}`

async function createLead(c: Client, body: Record<string, unknown> = {}) {
  const res = await c.post<LeadDetail>('/v1/leads', {
    dataAuthorization: true,
    phone: phone(),
    ...body,
  })
  if (res.status !== 201) throw new Error(`crear lead falló: ${JSON.stringify(res.body)}`)
  return res.body.data
}

async function outbox(tenantId: string, type: string) {
  return t.admin<{ type: string; payload: Record<string, unknown> }[]>`
    select type, payload from public.outbox_events
    where tenant_id = ${tenantId} and type = ${type} order by created_at`
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Leads A ${uniq()}`)
  B = await registerTenant(t.app, `Leads B ${uniq()}`)
  agentA = await addMember(t, A.client, 'agent', 'Agente Leads')
  readerA = (await addMember(t, A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('alta y edición', () => {
  it('crea con teléfono normalizado, auditoría y evento; duplicado → 409', async () => {
    const res = await agentA.client.post<LeadDetail>('/v1/leads', {
      dataAuthorization: true,
      phone: '300-765 4321',
      name: 'Laura Ríos',
      email: 'LAURA@correo.test',
      tags: ['vip', 'vip', 'centro'],
      preferences: { operation_type: 'rent', budget_max: 3_000_000 },
    })
    expect(res.status).toBe(201)
    const lead = leadDetailSchema.parse(res.body.data)
    expect(lead).toMatchObject({
      phone: '+573007654321',
      email: 'laura@correo.test',
      status: 'new',
      source: 'manual',
      tags: ['vip', 'centro'],
      botPaused: false,
      counts: { conversations: 0, appointments: 0, propertyViews: 0, openEscalations: 0 },
    })
    // perfil 5+5+5 +10 (presupuesto) +10 (operación) + etapa 5 + recencia 10.
    expect(lead.computedScore).toMatchObject({ value: 50, label: 'Medio' })
    const [a] = await t.admin`select action from public.audit_log where entity_id = ${lead.id}`
    expect(a?.action).toBe('lead.created')
    const dup = await A.client.post('/v1/leads', {
      dataAuthorization: true,
      phone: '+57 300 765 4321',
    })
    expect(dup.status).toBe(409)
    expect(dup.body.error.message).toBe('Ya existe un lead con este teléfono')
  })

  it('validación 400: teléfono, puntaje, estado; asesor de otro tenant', async () => {
    const bad = await A.client.post('/v1/leads', {
      dataAuthorization: true,
      phone: 'abc',
      score: 101,
      status: 'raro',
    })
    expect(bad.status).toBe(400)
    const paths = (bad.body.error.details as { path: string[] }[]).map((d) => d.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['phone', 'score', 'status']))
    const foreign = await A.client.post('/v1/leads', {
      dataAuthorization: true,
      phone: phone(),
      assignedTo: B.userId,
    })
    expect(foreign.status).toBe(400)
  })

  it('puntaje > 40 califica a un lead nuevo, sin degradar estados avanzados (bug v1)', async () => {
    const created = await createLead(A.client, { score: 45 })
    expect(created.status).toBe('qualified')
    const l = await createLead(A.client)
    const upd = await A.client.patch<LeadDetail>(`/v1/leads/${l.id}`, { score: 60 })
    expect(upd.body.data).toMatchObject({ score: 60, status: 'qualified' })
    await A.client.patch(`/v1/leads/${l.id}/status`, { status: 'negotiating' })
    const again = await A.client.patch<LeadDetail>(`/v1/leads/${l.id}`, { score: 80 })
    expect(again.body.data.status).toBe('negotiating')
    const explicit = await createLead(A.client)
    const r = await A.client.patch<LeadDetail>(`/v1/leads/${explicit.id}`, {
      score: 90,
      status: 'contacted',
    })
    expect(r.body.data.status).toBe('contacted')
  })

  it('asignar, etiquetas y notas; mover de estado; read_only y agente (borrar) → 403', async () => {
    const l = await createLead(A.client)
    const upd = await A.client.patch<LeadDetail>(`/v1/leads/${l.id}`, {
      assignedTo: agentA.id,
      tags: ['seguimiento'],
      notes: 'Llamar el lunes',
    })
    expect(upd.body.data).toMatchObject({
      assignedTo: agentA.id,
      assignedUser: { id: agentA.id, fullName: 'Agente Leads' },
      tags: ['seguimiento'],
      notes: 'Llamar el lunes',
    })
    const moved = await agentA.client.patch<LeadDetail>(`/v1/leads/${l.id}/status`, {
      status: 'interested',
    })
    expect(moved.body.data.status).toBe('interested')
    const [audit] = await t.admin`
      select diff from public.audit_log where entity_id = ${l.id} and action = 'lead.status_changed'`
    expect(audit?.diff).toEqual({ status: { from: 'new', to: 'interested' } })
    expect((await readerA.patch(`/v1/leads/${l.id}`, { notes: 'x' })).status).toBe(403)
    expect(
      (await readerA.post('/v1/leads', { dataAuthorization: true, phone: phone() })).status,
    ).toBe(403)
    expect((await agentA.client.del(`/v1/leads/${l.id}`)).status).toBe(403)
    expect((await A.client.del(`/v1/leads/${l.id}`)).body.data).toEqual({ id: l.id, deleted: true })
    expect((await A.client.get(`/v1/leads/${l.id}`)).status).toBe(404)
  })
})

describe('listado, filtros, paginación y kanban', () => {
  let T: Awaited<ReturnType<typeof registerTenant>>
  let agent: { client: Client; id: string }

  beforeAll(async () => {
    T = await registerTenant(t.app, `Leads lista ${uniq()}`)
    agent = await addMember(t, T.client, 'agent', 'Asesora Lista')
    const specs: Record<string, unknown>[] = [
      { name: 'Ana Álvarez', status: 'new', source: 'whatsapp', score: 10 },
      { name: 'Bruno Bedoya', status: 'new', source: 'web', score: 20, assignedTo: agent.id },
      { name: 'Carla Castro', status: 'contacted', source: 'web', score: 30, tags: ['vip'] },
      { name: 'Diego Duque', status: 'interested', source: 'referral', score: 35 },
      { name: 'Elena Estrada', status: 'won', source: 'manual', score: 38, email: 'elena@x.test' },
      { name: 'Félix Franco', status: 'lost', source: 'manual', score: 5, assignedTo: agent.id },
    ]
    for (const s of specs) await createLead(T.client, s)
    // Fechas controladas para orden y rangos.
    await t.admin`update public.leads set last_contact_at = now() - (interval '1 day' * score),
      created_at = now() - (interval '1 day' * score) where tenant_id = ${T.tenantId}`
  })

  it('pagina y ordena (nulos al final) con totales', async () => {
    const p1 = await T.client.get<Paginated<LeadListItem>>(
      '/v1/leads?pageSize=4&sort=name&order=asc',
    )
    const parsed = paginatedSchema(leadListItemSchema).parse(p1.body.data)
    expect(parsed).toMatchObject({ total: 6, totalPages: 2, page: 1 })
    expect(parsed.items.map((l) => l.name)).toEqual([
      'Ana Álvarez',
      'Bruno Bedoya',
      'Carla Castro',
      'Diego Duque',
    ])
    const p2 = await T.client.get<Paginated<LeadListItem>>(
      '/v1/leads?pageSize=4&page=2&sort=name&order=asc',
    )
    expect(p2.body.data.items.map((l) => l.name)).toEqual(['Elena Estrada', 'Félix Franco'])
    const byScore = await T.client.get<Paginated<LeadListItem>>('/v1/leads?sort=score&order=desc')
    expect(byScore.body.data.items.map((l) => l.score)).toEqual([38, 35, 30, 20, 10, 5])
    const recent = await T.client.get<Paginated<LeadListItem>>('/v1/leads')
    expect(recent.body.data.items[0]?.name).toBe('Félix Franco')
    expect((await T.client.get('/v1/leads?pageSize=101')).status).toBe(400)
    expect((await T.client.get('/v1/leads?sort=telefono')).status).toBe(400)
  })

  it('filtros: estados, fuente, asignado (me/unassigned/uuid), búsqueda, etiqueta, puntaje, fechas', async () => {
    const names = async (qs: string, c: Client = T.client) =>
      (
        await c.get<Paginated<LeadListItem>>(`/v1/leads?pageSize=100&sort=name&order=asc&${qs}`)
      ).body.data.items.map((l) => l.name)
    expect(await names('status=new,contacted')).toEqual([
      'Ana Álvarez',
      'Bruno Bedoya',
      'Carla Castro',
    ])
    expect(await names('source=web')).toEqual(['Bruno Bedoya', 'Carla Castro'])
    expect(await names(`assignedTo=${agent.id}`)).toEqual(['Bruno Bedoya', 'Félix Franco'])
    expect(await names('assignedTo=me', agent.client)).toEqual(['Bruno Bedoya', 'Félix Franco'])
    expect(await names('assignedTo=unassigned')).toHaveLength(4)
    expect(await names('search=castro')).toEqual(['Carla Castro'])
    expect(await names('search=elena@x')).toEqual(['Elena Estrada'])
    expect(await names('search=%25')).toEqual([])
    expect(await names('tag=vip')).toEqual(['Carla Castro'])
    expect(await names('scoreMin=35')).toEqual(['Diego Duque', 'Elena Estrada'])
    const from = new Date(Date.now() - 12 * 86_400_000).toISOString()
    expect(await names(`createdFrom=${encodeURIComponent(from)}`)).toEqual([
      'Ana Álvarez',
      'Félix Franco',
    ])
    const to = new Date(Date.now() - 32 * 86_400_000).toISOString()
    expect(await names(`lastContactTo=${encodeURIComponent(to)}`)).toEqual([
      'Diego Duque',
      'Elena Estrada',
    ])
    const one = await T.client.get<Paginated<LeadListItem>>('/v1/leads?pageSize=100')
    const digits = one.body.data.items[0]?.phone?.slice(-7) ?? ''
    expect(await names(`search=${digits}`)).toHaveLength(1)
  })

  it('kanban: columnas de los 7 estados con totales, límite por columna y urgentes', async () => {
    const extra = await createLead(T.client, { name: 'Gina Gil', status: 'new' })
    const lead = await t.admin<{ id: string }[]>`select id from public.leads
      where tenant_id = ${T.tenantId} and name = 'Ana Álvarez'`
    await t.admin`insert into public.escalations (tenant_id, lead_id, reason, priority)
      values (${T.tenantId}, ${lead[0]?.id ?? ''}, 'complaint', 'critical')`
    const res = await T.client.get<LeadBoard>('/v1/leads/board?perColumn=2')
    const board = leadBoardSchema.parse(res.body.data)
    expect(board.columns.map((c) => c.status)).toEqual([
      'new',
      'qualified',
      'contacted',
      'interested',
      'negotiating',
      'won',
      'lost',
    ])
    const col = (s: string) => board.columns.find((c) => c.status === s)
    expect(col('new')?.total).toBe(3)
    expect(col('new')?.items).toHaveLength(2)
    expect(col('new')?.items[0]?.id).toBe(extra.id)
    expect(col('qualified')).toMatchObject({ total: 0, items: [] })
    expect(col('won')?.total).toBe(1)
    expect(board.urgent.map((u) => u.name)).toEqual(['Ana Álvarez'])
    expect(board.urgent[0]?.hasCriticalEscalation).toBe(true)
    const mine = await agent.client.get<LeadBoard>('/v1/leads/board?assignedTo=me')
    expect(mine.body.data.columns.reduce((n, c) => n + c.total, 0)).toBe(2)
    const search = await T.client.get<LeadBoard>('/v1/leads/board?search=gina')
    expect(search.body.data.columns.find((c) => c.status === 'new')?.total).toBe(1)
    // Conteos por estado con el filtro de origen del listado.
    const web = await T.client.get<LeadBoard>('/v1/leads/board?perColumn=1&source=web')
    const webCols = leadBoardSchema.parse(web.body.data).columns
    expect(webCols.find((c) => c.status === 'new')?.total).toBe(1)
    expect(webCols.find((c) => c.status === 'contacted')?.total).toBe(1)
    expect(webCols.reduce((n, c) => n + c.total, 0)).toBe(2)
    // 5.5: filtros de origen y estado también en el tablero.
    const total = (b: LeadBoard) => b.columns.reduce((n, c) => n + c.total, 0)
    const webAll = await T.client.get<LeadBoard>('/v1/leads/board?source=web')
    expect(total(webAll.body.data)).toBe(2)
    const onlyWon = await T.client.get<LeadBoard>('/v1/leads/board?status=won')
    expect(onlyWon.body.data.columns).toHaveLength(7)
    expect(total(onlyWon.body.data)).toBe(1)
    expect(onlyWon.body.data.columns.find((c) => c.status === 'new')).toMatchObject({
      total: 0,
      items: [],
    })
    expect((await T.client.get('/v1/leads/board?source=fax')).status).toBe(400)
  })
})

describe('bot: pausa y reanudación (outbox + tiempo real)', () => {
  let leadId: string
  let convId: string

  beforeAll(async () => {
    leadId = (await createLead(A.client, { name: 'Con conversación' })).id
    const [c] = await t.admin<{ id: string }[]>`insert into public.conversations
      (tenant_id, lead_id, status) values (${A.tenantId}, ${leadId}, 'active') returning id`
    convId = c?.id ?? ''
    await t.admin`insert into public.conversations (tenant_id, lead_id, status, ended_at)
      values (${A.tenantId}, ${leadId}, 'closed', now() - interval '10 days')`
  })

  it('pausa las conversaciones abiertas, emite lead.bot_paused y SSE en la misma transacción', async () => {
    const events: RealtimeEvent[] = []
    const unsubscribe = await t.deps.realtime.subscribe(A.tenantId, (e) => events.push(e))
    try {
      const res = await agentA.client.post<BotPauseResult>(`/v1/leads/${leadId}/bot/pause`, {})
      expect(res.body.data).toEqual({ leadId, botPaused: true, conversationsAffected: 1 })
      const [conv] = await t.admin`select bot_paused, bot_paused_reason, bot_paused_at
        from public.conversations where id = ${convId}`
      expect(conv).toMatchObject({ bot_paused: true, bot_paused_reason: 'manual' })
      expect(conv?.bot_paused_at).toBeInstanceOf(Date)
      const ev = await outbox(A.tenantId, 'lead.bot_paused')
      expect(ev.map((e) => e.payload)).toEqual([
        { leadId, conversationId: convId, reason: 'manual' },
      ])
      const start = Date.now()
      while (!events.some((e) => e.type === 'conversation.updated') && Date.now() - start < 3000) {
        await new Promise((r) => setTimeout(r, 25))
      }
      expect(events.find((e) => e.type === 'conversation.updated')?.data).toEqual({
        id: convId,
        leadId,
        status: 'active',
        botPaused: true,
      })
    } finally {
      await unsubscribe()
    }
    const detail = await A.client.get<LeadDetail>(`/v1/leads/${leadId}`)
    expect(detail.body.data.botPaused).toBe(true)
    // Idempotente: pausar de nuevo con el mismo motivo no emite otro evento.
    const again = await A.client.post<BotPauseResult>(`/v1/leads/${leadId}/bot/pause`, {})
    expect(again.body.data.conversationsAffected).toBe(0)
    expect(await outbox(A.tenantId, 'lead.bot_paused')).toHaveLength(1)
  })

  it('reanuda: limpia motivo y fecha, emite lead.bot_unpaused', async () => {
    const res = await A.client.post<BotPauseResult>(`/v1/leads/${leadId}/bot/resume`)
    expect(res.body.data).toEqual({ leadId, botPaused: false, conversationsAffected: 1 })
    const [conv] = await t.admin`select bot_paused, bot_paused_reason, bot_paused_at
      from public.conversations where id = ${convId}`
    expect(conv).toMatchObject({ bot_paused: false, bot_paused_reason: null, bot_paused_at: null })
    const ev = await outbox(A.tenantId, 'lead.bot_unpaused')
    expect(ev.map((e) => e.payload)).toEqual([{ leadId, conversationId: convId, by: 'team' }])
  })

  it('sin conversación abierta: crea una activa ya pausada (v1 no pausaba nada)', async () => {
    const l = await createLead(A.client)
    const res = await A.client.post<BotPauseResult>(`/v1/leads/${l.id}/bot/pause`, {
      reason: 'atención humana',
    })
    expect(res.body.data.conversationsAffected).toBe(1)
    const convs = await A.client.get<{ items: Conversation[] }>(`/v1/leads/${l.id}/conversations`)
    expect(convs.body.data.items).toHaveLength(1)
    expect(convs.body.data.items[0]).toMatchObject({
      status: 'active',
      botPaused: true,
      botPausedReason: 'atención humana',
      messageCount: 0,
    })
  })

  it('si la transacción falla no queda pausa ni evento (outbox transaccional)', async () => {
    const l = await createLead(A.client)
    await t.su`create function public.tmp_fail_audit() returns trigger language plpgsql as $$
      begin if new.action = 'lead.bot_paused' then raise exception 'falla simulada'; end if; return new; end $$`
    await t.su`create trigger tmp_fail_audit before insert on public.audit_log
      for each row execute function public.tmp_fail_audit()`
    try {
      const res = await A.client.post(`/v1/leads/${l.id}/bot/pause`, {})
      expect(res.status).toBe(500)
    } finally {
      await t.su`drop trigger tmp_fail_audit on public.audit_log`
      await t.su`drop function public.tmp_fail_audit()`
    }
    const events = await outbox(A.tenantId, 'lead.bot_paused')
    expect(events.some((e) => e.payload.leadId === l.id)).toBe(false)
    const [n] =
      await t.admin`select count(*)::int as n from public.conversations where lead_id = ${l.id}`
    expect(n?.n).toBe(0)
  })

  it('por conversación: pausa/reanuda, cerrar fija ended_at; cerrada no se pausa', async () => {
    const p = await A.client.post<Conversation>(`/v1/conversations/${convId}/bot/pause`, {
      reason: 'manual',
    })
    expect(conversationSchema.parse(p.body.data)).toMatchObject({ botPaused: true })
    const r = await A.client.post<Conversation>(`/v1/conversations/${convId}/bot/resume`)
    expect(r.body.data.botPaused).toBe(false)
    const closed = await A.client.patch<Conversation>(`/v1/conversations/${convId}`, {
      status: 'closed',
    })
    expect(closed.body.data.status).toBe('closed')
    expect(closed.body.data.endedAt).not.toBeNull()
    const res = await A.client.post(`/v1/conversations/${convId}/bot/pause`, {})
    expect(res.status).toBe(409)
    const reopened = await A.client.patch<Conversation>(`/v1/conversations/${convId}`, {
      status: 'active',
    })
    expect(reopened.body.data.endedAt).toBeNull()
    expect((await readerA.post(`/v1/conversations/${convId}/bot/pause`, {})).status).toBe(403)
  })
})

describe('conversaciones y mensajes (cursor)', () => {
  let leadId: string
  let convId: string

  beforeAll(async () => {
    leadId = (await createLead(A.client, { name: 'Con mensajes' })).id
    const [c] = await t.admin<{ id: string }[]>`insert into public.conversations
      (tenant_id, lead_id, status) values (${A.tenantId}, ${leadId}, 'active') returning id`
    convId = c?.id ?? ''
    // 7 mensajes; los números 3, 4 y 5 comparten milisegundo (distintos microsegundos).
    const base = '2026-11-01 10:00:00'
    const stamps = [
      `${base}.001000`,
      `${base}.002000`,
      `${base}.003100`,
      `${base}.003200`,
      `${base}.003300`,
      `${base}.004000`,
      `${base}.005000`,
    ]
    for (const [i, at] of stamps.entries()) {
      await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
        values (${A.tenantId}, ${convId}, ${i % 2 ? 'assistant' : 'user'}, ${`m${i + 1}`},
        ${`${at}+00`}::timestamptz)`
    }
  })

  it('lista las conversaciones del lead con conteo y último mensaje', async () => {
    const res = await readerA.get<{ items: Conversation[] }>(`/v1/leads/${leadId}/conversations`)
    expect(res.body.data.items).toHaveLength(1)
    expect(res.body.data.items[0]).toMatchObject({
      id: convId,
      messageCount: 7,
      lastMessageAt: '2026-11-01T10:00:00.005Z',
    })
    const one = await readerA.get<Conversation>(`/v1/conversations/${convId}`)
    expect(one.body.data.messageCount).toBe(7)
  })

  it('pagina hacia atrás sin perder ni repetir mensajes del mismo milisegundo', async () => {
    const seen: string[] = []
    let before: string | null = null
    const pages: string[][] = []
    do {
      const qs: string = before ? `&before=${encodeURIComponent(before)}` : ''
      const res = await readerA.get<MessagePage>(
        `/v1/conversations/${convId}/messages?limit=2${qs}`,
      )
      const page = messagePageSchema.parse(res.body.data)
      pages.push(page.items.map((m) => m.content))
      seen.unshift(...page.items.map((m) => m.content))
      before = page.nextBefore
    } while (before && pages.length < 10)
    expect(seen).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'])
    expect(pages[0]).toEqual(['m6', 'm7'])
  })

  it('order=desc devuelve los más recientes primero', async () => {
    const res = await readerA.get<MessagePage>(
      `/v1/conversations/${convId}/messages?limit=3&order=desc`,
    )
    expect(res.body.data.items.map((m) => m.content)).toEqual(['m7', 'm6'])
    expect(res.body.data.nextBefore).toBe('2026-11-01T10:00:00.004Z')
    const all = await readerA.get<MessagePage>(`/v1/conversations/${convId}/messages`)
    expect(all.body.data.items).toHaveLength(7)
    expect(all.body.data.nextBefore).toBeNull()
  })
})

describe('vistas de propiedades', () => {
  it('upsert, lista con resumen, contadores del puntaje y borrado', async () => {
    const lead = await createLead(A.client)
    const p = await A.client.post<PropertyDetail>('/v1/properties', {
      title: 'Apartamento visto por el lead',
      propertyType: 'apartment',
      operationType: 'rent',
      price: 2_000_000,
      rentPrice: 1_900_000,
      city: 'Medellín',
      state: 'Antioquia',
      address: 'Cra 70 # 1-2',
    })
    const pid = p.body.data.id
    const first = await agentA.client.post<LeadPropertyView>(
      `/v1/leads/${lead.id}/property-views`,
      {
        propertyId: pid,
        notes: 'Le gustó',
      },
    )
    expect(first.status).toBe(201)
    expect(leadPropertyViewSchema.parse(first.body.data)).toMatchObject({
      propertyId: pid,
      source: 'manual',
      notes: 'Le gustó',
      property: { title: 'Apartamento visto por el lead', rentPrice: 1_900_000 },
    })
    const second = await agentA.client.post<LeadPropertyView>(
      `/v1/leads/${lead.id}/property-views`,
      { propertyId: pid, source: 'whatsapp_bot' },
    )
    expect(second.body.data).toMatchObject({ id: first.body.data.id, source: 'whatsapp_bot' })
    expect(second.body.data.notes).toBe('Le gustó')
    const list = await readerA.get<{ items: LeadPropertyView[] }>(
      `/v1/leads/${lead.id}/property-views`,
    )
    expect(list.body.data.items).toHaveLength(1)
    const detail = await A.client.get<LeadDetail>(`/v1/leads/${lead.id}`)
    expect(detail.body.data.counts.propertyViews).toBe(1)
    expect(detail.body.data.computedScore.parts.propertyViews).toBe(5)
    const [foreign] = await t.admin<{ id: string }[]>`select id from public.properties
      where tenant_id <> ${A.tenantId} limit 1`
    const bad = await A.client.post(`/v1/leads/${lead.id}/property-views`, {
      propertyId: foreign?.id,
    })
    expect(bad.status).toBe(400)
    expect((await readerA.del(`/v1/leads/${lead.id}/property-views/${pid}`)).status).toBe(403)
    const del = await A.client.del(`/v1/leads/${lead.id}/property-views/${pid}`)
    expect(del.body.data).toEqual({ id: pid, deleted: true })
    expect((await A.client.del(`/v1/leads/${lead.id}/property-views/${pid}`)).status).toBe(404)
  })
})

describe('aislamiento entre tenants', () => {
  it('B no lee ni modifica leads, conversaciones ni mensajes de A → 404', async () => {
    const lead = await createLead(A.client, { name: 'Privado de A' })
    const [c] = await t.admin<{ id: string }[]>`insert into public.conversations
      (tenant_id, lead_id) values (${A.tenantId}, ${lead.id}) returning id`
    const conv = c?.id ?? ''
    const b = B.client
    expect((await b.get(`/v1/leads/${lead.id}`)).status).toBe(404)
    expect((await b.patch(`/v1/leads/${lead.id}`, { notes: 'B' })).status).toBe(404)
    expect((await b.patch(`/v1/leads/${lead.id}/status`, { status: 'won' })).status).toBe(404)
    expect((await b.del(`/v1/leads/${lead.id}`)).status).toBe(404)
    expect((await b.post(`/v1/leads/${lead.id}/bot/pause`, {})).status).toBe(404)
    expect((await b.post(`/v1/leads/${lead.id}/bot/resume`)).status).toBe(404)
    expect((await b.get(`/v1/leads/${lead.id}/conversations`)).status).toBe(404)
    expect((await b.get(`/v1/leads/${lead.id}/property-views`)).status).toBe(404)
    expect((await b.get(`/v1/conversations/${conv}`)).status).toBe(404)
    expect((await b.get(`/v1/conversations/${conv}/messages`)).status).toBe(404)
    expect((await b.patch(`/v1/conversations/${conv}`, { status: 'closed' })).status).toBe(404)
    expect((await b.post(`/v1/conversations/${conv}/bot/pause`, {})).status).toBe(404)
    const list = await b.get<Paginated<LeadListItem>>('/v1/leads?pageSize=100')
    expect(list.body.data.items.some((l) => l.id === lead.id)).toBe(false)
    // Mismo teléfono en otro tenant: permitido.
    expect((await b.post('/v1/leads', { dataAuthorization: true, phone: lead.phone })).status).toBe(
      201,
    )
    const [row] = await t.admin`select notes, status from public.leads where id = ${lead.id}`
    expect(row).toMatchObject({ notes: null, status: 'new' })
  })
})

describe('límite del plan: leads por mes', () => {
  it('límites ENCENDIDOS: con 300 leads este mes (plan esencial) el siguiente responde 402', async () => {
    const on = await buildIntApp({ PLAN_LIMITS_ENABLED: 'true' })
    const T = await registerTenant(on.app, `Leads plan ${uniq()}`)
    await t.admin`insert into public.leads (tenant_id, phone)
      select ${T.tenantId}, '+5731' || lpad(g::text, 8, '0') from generate_series(1, 299) g`
    // Uno del mes pasado no cuenta.
    await t.admin`insert into public.leads (tenant_id, phone, created_at)
      values (${T.tenantId}, '+573199999999', now() - interval '40 days')`
    expect(
      (await T.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })).status,
    ).toBe(201)
    const res = await T.client.post('/v1/leads', { dataAuthorization: true, phone: phone() })
    expect(res.status).toBe(402)
    expect(res.body.error).toMatchObject({
      code: 'PLAN_LIMIT',
      details: { resource: 'leadsPerMonth', current: 300, limit: 300 },
    })
    await on.close()
  })

  it('límites APAGADOS (por defecto): con 300 leads este mes el siguiente se crea igual', async () => {
    const T = await registerTenant(t.app, `Leads sin plan ${uniq()}`)
    await t.admin`insert into public.leads (tenant_id, phone)
      select ${T.tenantId}, '+5732' || lpad(g::text, 8, '0') from generate_series(1, 300) g`
    const res = await T.client.post<LeadDetail>('/v1/leads', {
      dataAuthorization: true,
      phone: phone(),
    })
    expect(res.status).toBe(201)
    expect(res.body.data.overPlan).toBe(false)
  })
})
