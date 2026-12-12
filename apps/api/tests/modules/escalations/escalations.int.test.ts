import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  type EscalationAttachment,
  type EscalationCreateResult,
  type EscalationDetail,
  type EscalationListItem,
  escalationCreateResultSchema,
  escalationDetailSchema,
  escalationListItemSchema,
  type Paginated,
  paginatedSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let agentAId: string
let readerA: Client
let leadA: string
let convA: string
let propA: string
let leadB: string

const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

async function invite(owner: Client, role: 'agent' | 'read_only') {
  const email = `${role}-${uniq()}@${TEST_DOMAIN}`
  const res = await owner.post<UserInviteResult>('/v1/users/invite', {
    email,
    fullName: `Usuario ${role}`,
    role,
  })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Rio-Cauca-Amanecer-77',
  })
  const c = new Client(t.app)
  await c.signIn(email, 'Rio-Cauca-Amanecer-77')
  return { client: c, id: res.body.data.user.id }
}

async function seedLead(tenantId: string, phone: string) {
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${tenantId}, ${phone}, 'Lead Prueba') returning id`
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, bot_paused, bot_paused_reason)
    values (${tenantId}, ${lead?.id ?? ''}, true, 'escalación') returning id`
  await t.admin`
    insert into public.messages (tenant_id, conversation_id, role, content, created_at) values
      (${tenantId}, ${conv?.id ?? ''}, 'user', 'Hola, tengo una fuga', now() - interval '2 minutes'),
      (${tenantId}, ${conv?.id ?? ''}, 'assistant', 'Te comunico con un asesor', now() - interval '1 minute')`
  return { lead: lead?.id ?? '', conv: conv?.id ?? '' }
}

async function upload(c: Client, escId: string, bytes: Uint8Array, type: string, name: string) {
  const form = new FormData()
  form.set('file', new File([bytes], name, { type }))
  return c.call<EscalationAttachment>('POST', `/v1/escalations/${escId}/attachments`, { form })
}

const outboxOf = (tenantId: string, type: string) =>
  t.admin<{ payload: Record<string, unknown> }[]>`
    select payload from public.outbox_events where tenant_id = ${tenantId} and type = ${type}
    order by created_at`

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Esc A ${uniq()}`)
  B = await registerTenant(t.app, `Esc B ${uniq()}`)
  const ag = await invite(A.client, 'agent')
  agentA = ag.client
  agentAId = ag.id
  readerA = (await invite(A.client, 'read_only')).client
  const a = await seedLead(A.tenantId, '+573001110001')
  leadA = a.lead
  convA = a.conv
  leadB = (await seedLead(B.tenantId, '+573001110002')).lead
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${A.tenantId}, 'Casa con fuga', 'house', 'rent', 2000000, 'Medellín', 'Antioquia') returning id`
  propA = p?.id ?? ''
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('crear y deduplicar', () => {
  let first: EscalationCreateResult

  it('crea una escalación manual (201, ticket, historial, auditoría, outbox, conversación escalada)', async () => {
    const res = await agentA.post<EscalationCreateResult>('/v1/escalations', {
      leadId: leadA,
      conversationId: convA,
      propertyId: propA,
      reason: 'Fuga de agua en el baño',
      problemCategory: 'plomeria',
      reasonDetail: 'El inquilino reporta fuga',
    })
    expect(res.status).toBe(201)
    first = escalationCreateResultSchema.parse(res.body.data)
    expect(first).toMatchObject({
      ticketNumber: 'ESC-00001',
      status: 'open',
      origin: 'manual',
      priority: 'normal',
      deduplicated: false,
      reporterName: 'Lead Prueba',
    })
    expect(first.history.map((h) => h.action)).toEqual(['created'])
    expect(first.recentMessages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(first.conversation?.status).toBe('escalated')
    const [aud] = await t.admin`
      select action from public.audit_log where entity_id = ${first.id} and action = 'escalation.created'`
    expect(aud).toBeDefined()
    const events = await outboxOf(A.tenantId, 'escalation.created')
    expect(events.at(-1)?.payload).toEqual({ escalationId: first.id, deduplicated: false })
  })

  it('mismo lead + motivo abierto → fusiona (200, deduplicated, sube prioridad, historial)', async () => {
    const res = await agentA.post<EscalationCreateResult>('/v1/escalations', {
      leadId: leadA,
      reason: 'Fuga de agua en el baño',
      priority: 'critical',
      reasonDetail: 'Ahora inunda la sala',
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ id: first.id, deduplicated: true, priority: 'critical' })
    expect(res.body.data.history.map((h) => h.action)).toEqual([
      'created',
      'deduplicated',
      'priority_raised',
    ])
    // Una prioridad menor no baja la existente.
    const again = await agentA.post<EscalationCreateResult>('/v1/escalations', {
      leadId: leadA,
      reason: 'Fuga de agua en el baño',
      priority: 'normal',
    })
    expect(again.body.data.priority).toBe('critical')
    const [n] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.escalations where tenant_id = ${A.tenantId}`
    expect(n?.n).toBe(1)
    const events = await outboxOf(A.tenantId, 'escalation.created')
    expect(events.at(-1)?.payload).toEqual({ escalationId: first.id, deduplicated: true })
  })

  it('carrera: dos creaciones simultáneas del mismo motivo → una sola escalación', async () => {
    const body = { leadId: leadA, reason: `Ruido nocturno ${uniq()}` }
    const [r1, r2] = await Promise.all([
      agentA.post<EscalationCreateResult>('/v1/escalations', body),
      A.client.post<EscalationCreateResult>('/v1/escalations', body),
    ])
    expect([r1.status, r2.status].sort()).toEqual([200, 201])
    expect(r1.body.data.id).toBe(r2.body.data.id)
  })

  it('valida: sin inmueble ni lead → 400; lead de otro tenant → 400; read_only → 403', async () => {
    expect((await agentA.post('/v1/escalations', { reason: 'Sin referencias' })).status).toBe(400)
    const cross = await agentA.post('/v1/escalations', { leadId: leadB, reason: 'Lead ajeno x' })
    expect(cross.status).toBe(400)
    expect(cross.body.error.code).toBe('VALIDATION_ERROR')
    const ro = await readerA.post('/v1/escalations', { leadId: leadA, reason: 'Solo lectura' })
    expect(ro.status).toBe(403)
  })
})

describe('transiciones', () => {
  let id: string

  beforeAll(async () => {
    const res = await A.client.post<EscalationCreateResult>('/v1/escalations', {
      leadId: leadA,
      conversationId: convA,
      reason: `Daño eléctrico ${uniq()}`,
      priority: 'high',
    })
    id = res.body.data.id
  })

  it('cerrar una abierta → 409 INVALID_STATE (resolver sí se puede)', async () => {
    const r = await A.client.post(`/v1/escalations/${id}/close`, { resolutionNotes: 'x' })
    expect(r.status).toBe(409)
    expect(r.body.error.code).toBe('INVALID_STATE')
    expect(
      (await A.client.post(`/v1/escalations/${id}/close`, { resolutionNotes: 'x' })).status,
    ).toBe(409)
  })

  it('asignar (open → in_progress) y solo admin reasigna', async () => {
    const res = await agentA.post<EscalationDetail>(`/v1/escalations/${id}/assign`, {})
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ status: 'in_progress', assignedTo: agentAId })
    expect(res.body.data.assignedAt).not.toBeNull()
    const re = await agentA.post(`/v1/escalations/${id}/assign`, { userId: A.userId })
    expect(re.status).toBe(403)
    const events = await outboxOf(A.tenantId, 'escalation.assigned')
    expect(events.at(-1)?.payload).toEqual({ escalationId: id, assignedTo: agentAId })
  })

  it('resolver: solo el asignado o un admin; con unpauseBot reactiva el bot', async () => {
    // El admin reasigna a sí mismo y el agente (ya no asignado) no puede resolver.
    await A.client.post(`/v1/escalations/${id}/assign`, { userId: A.userId })
    const denied = await agentA.post(`/v1/escalations/${id}/resolve`, { resolutionNotes: 'Listo' })
    expect(denied.status).toBe(403)
    const res = await A.client.post<EscalationDetail>(`/v1/escalations/${id}/resolve`, {
      resolutionNotes: 'Se cambió el breaker',
      unpauseBot: true,
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      status: 'resolved',
      resolutionNotes: 'Se cambió el breaker',
    })
    expect(res.body.data.conversation).toMatchObject({ botPaused: false })
    const events = await outboxOf(A.tenantId, 'escalation.resolved')
    expect(events.at(-1)?.payload).toEqual({ escalationId: id, unpauseBot: true })
  })

  it('cerrar, notas, reabrir; historial completo y auditoría', async () => {
    const closed = await A.client.post<EscalationDetail>(`/v1/escalations/${id}/close`, {
      resolutionNotes: 'Cliente conforme',
    })
    expect(closed.body.data.status).toBe('closed')
    expect(closed.body.data.closedAt).not.toBeNull()
    expect(
      (await agentA.patch(`/v1/escalations/${id}`, { priority: 'normal' })).body.error.code,
    ).toBe('INVALID_STATE')
    await agentA.post(`/v1/escalations/${id}/notes`, { note: 'Seguimiento en 1 mes' })
    const reopened = await agentA.post<EscalationDetail>(`/v1/escalations/${id}/reopen`, {
      note: 'Volvió a fallar',
    })
    expect(reopened.body.data).toMatchObject({ status: 'open', assignedTo: null })
    expect(reopened.body.data.history.map((h) => h.action)).toEqual([
      'created',
      'assigned',
      'assigned',
      'resolved',
      'closed',
      'note',
      'reopened',
    ])
    const rows = await t.admin<{ action: string }[]>`
      select action from public.audit_log where entity_id = ${id} order by created_at`
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'escalation.created',
        'escalation.assigned',
        'escalation.resolved',
        'escalation.closed',
        'escalation.note_added',
        'escalation.reopened',
      ]),
    )
  })

  it('PATCH actualiza y deja historial con cambios', async () => {
    const res = await agentA.patch<EscalationDetail>(`/v1/escalations/${id}`, {
      priority: 'critical',
      problemCategory: 'electricidad',
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ priority: 'critical', problemCategory: 'electricidad' })
    expect(res.body.data.history.at(-1)).toMatchObject({
      action: 'updated',
      changes: { priority: { from: 'high', to: 'critical' } },
    })
  })
})

describe('Marcar como resuelta ', () => {
  it('una abierta sin asignar se resuelve sin nota: quita «escalado», deja la IA pausada y queda asignada a quien resolvió', async () => {
    const seeded = await seedLead(A.tenantId, '+573001110055')
    await t.admin`update public.conversations set status = 'escalated' where id = ${seeded.conv}`
    const created = await A.client.post<EscalationCreateResult>('/v1/escalations', {
      leadId: seeded.lead,
      conversationId: seeded.conv,
      reason: `Pidió una persona ${uniq()}`,
    })
    const res = await agentA.post<EscalationDetail>(
      `/v1/escalations/${created.body.data.id}/resolve`,
      {},
    )
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      status: 'resolved',
      resolutionNotes: null,
      assignedTo: agentAId,
    })
    const [conv] = await t.admin<{ status: string; bot_paused: boolean }[]>`
      select status, bot_paused from public.conversations where id = ${seeded.conv}`
    expect(conv).toMatchObject({ status: 'active', bot_paused: true })
  })

  it('resolver y reactivar la IA en el mismo paso; una escalación en gestión de otro agente → 403', async () => {
    const seeded = await seedLead(A.tenantId, '+573001110056')
    await t.admin`update public.conversations set status = 'escalated' where id = ${seeded.conv}`
    const created = await A.client.post<EscalationCreateResult>('/v1/escalations', {
      leadId: seeded.lead,
      conversationId: seeded.conv,
      reason: `Queja ${uniq()}`,
    })
    const id = created.body.data.id
    await A.client.post(`/v1/escalations/${id}/assign`, { userId: A.userId })
    expect((await agentA.post(`/v1/escalations/${id}/resolve`, {})).status).toBe(403)
    const ok = await A.client.post<EscalationDetail>(`/v1/escalations/${id}/resolve`, {
      resolutionNotes: '  ',
      unpauseBot: true,
    })
    expect(ok.status).toBe(200)
    expect(ok.body.data.resolutionNotes).toBeNull()
    const [conv] = await t.admin<{ status: string; bot_paused: boolean }[]>`
      select status, bot_paused from public.conversations where id = ${seeded.conv}`
    expect(conv).toMatchObject({ status: 'active', bot_paused: false })
  })
})

describe('listado, filtros, permisos y aislamiento', () => {
  it('lista paginada con filtros y búsqueda', async () => {
    const res = await readerA.get<Paginated<EscalationListItem>>(
      '/v1/escalations?pageSize=50&sort=priority',
    )
    expect(res.status).toBe(200)
    const page = paginatedSchema(escalationListItemSchema).parse(res.body.data)
    expect(page.total).toBeGreaterThanOrEqual(3)
    expect(page.items[0]?.priority).toBe('critical')
    const open = await readerA.get<Paginated<EscalationListItem>>('/v1/escalations?status=open')
    expect(open.body.data.items.every((e) => e.status === 'open')).toBe(true)
    const byTicket = await readerA.get<Paginated<EscalationListItem>>(
      '/v1/escalations?search=ESC-00001',
    )
    expect(byTicket.body.data.items.map((e) => e.ticketNumber)).toEqual(['ESC-00001'])
    const unassigned = await A.client.get<Paginated<EscalationListItem>>(
      '/v1/escalations?assignedTo=unassigned',
    )
    expect(unassigned.body.data.items.every((e) => e.assignedTo === null)).toBe(true)
    const future = await A.client.get<Paginated<EscalationListItem>>(
      `/v1/escalations?dateFrom=${encodeURIComponent(new Date(Date.now() + 86_400_000).toISOString())}`,
    )
    expect(future.body.data.total).toBe(0)
    expect((await A.client.get('/v1/escalations?priority=medium')).status).toBe(400)
  })

  it('tenant B no ve ni modifica escalaciones de A (404)', async () => {
    const list = await A.client.get<Paginated<EscalationListItem>>('/v1/escalations')
    const id = list.body.data.items[0]?.id ?? ''
    expect((await B.client.get(`/v1/escalations/${id}`)).status).toBe(404)
    expect((await B.client.patch(`/v1/escalations/${id}`, { priority: 'high' })).status).toBe(404)
    expect((await B.client.post(`/v1/escalations/${id}/assign`, {})).status).toBe(404)
    expect((await B.client.post(`/v1/escalations/${id}/notes`, { note: 'x' })).status).toBe(404)
    const bList = await B.client.get<Paginated<EscalationListItem>>('/v1/escalations')
    expect(bList.body.data.total).toBe(0)
    const detail = await readerA.get<EscalationDetail>(`/v1/escalations/${id}`)
    expect(escalationDetailSchema.parse(detail.body.data).id).toBe(id)
  })
})

describe('adjuntos (E-1)', () => {
  let escId: string
  let att: EscalationAttachment

  beforeAll(async () => {
    const res = await agentA.post<EscalationCreateResult>('/v1/escalations', {
      propertyId: propA,
      reason: `Humedad en pared ${uniq()}`,
    })
    escId = res.body.data.id
  })

  it('sube imagen y PDF válidos (201) y los lista', async () => {
    const res = await upload(agentA, escId, PNG, 'image/png', 'foto.png')
    expect(res.status).toBe(201)
    att = res.body.data
    // Archivo privado: la URL sale firmada para quien puede verla.
    expect(att.fileUrl).toMatch(
      new RegExp(`^/media/${A.tenantId}/escalations/[0-9a-f-]+\\.png\\?exp=\\d+&sig=[\\w-]{43}$`),
    )
    const key = (att.fileUrl.split('?')[0] ?? '').replace('/media/', '')
    expect(existsSync(path.join(t.storageRoot, key))).toBe(true)
    const pdf = await upload(
      agentA,
      escId,
      new TextEncoder().encode('%PDF-1.4\n%%EOF'),
      'application/pdf',
      'acta.pdf',
    )
    expect(pdf.status).toBe(201)
    const list = await readerA.get<{ items: EscalationAttachment[] }>(
      `/v1/escalations/${escId}/attachments`,
    )
    expect(list.body.data.items).toHaveLength(2)
    const detail = await readerA.get<EscalationDetail>(`/v1/escalations/${escId}`)
    expect(detail.body.data.attachmentsCount).toBe(2)
    expect(detail.body.data.history.filter((h) => h.action === 'attachment_added')).toHaveLength(2)
  })

  it('rechaza firma falsa / tipo no permitido (415), vacío (400), > 10 MB (413), read_only (403)', async () => {
    const fake = await upload(
      agentA,
      escId,
      new TextEncoder().encode('<html>'),
      'image/png',
      'x.png',
    )
    expect(fake.status).toBe(415)
    const txt = await upload(agentA, escId, new TextEncoder().encode('hola'), 'text/plain', 'a.txt')
    expect(txt.status).toBe(415)
    expect((await upload(agentA, escId, new Uint8Array(), 'image/png', 'v.png')).status).toBe(400)
    const big = new Uint8Array(10 * 1024 * 1024 + 10)
    big.set(PNG)
    expect((await upload(agentA, escId, big, 'image/png', 'big.png')).status).toBe(413)
    expect((await upload(readerA, escId, PNG, 'image/png', 'r.png')).status).toBe(403)
    expect((await upload(B.client, escId, PNG, 'image/png', 'b.png')).status).toBe(404)
  })

  it('borra el adjunto y su archivo; otro tenant → 404', async () => {
    const url = `/v1/escalations/${escId}/attachments/${att.id}`
    expect((await B.client.del(url)).status).toBe(404)
    const res = await agentA.del(url)
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ id: att.id, deleted: true })
    expect(
      existsSync(
        path.join(t.storageRoot, (att.fileUrl.split('?')[0] ?? '').replace('/media/', '')),
      ),
    ).toBe(false)
    expect((await agentA.del(url)).status).toBe(404)
  })
})

describe('foto del cliente y de quien actuó ', () => {
  it('el equipo ve la foto del lead en lista y detalle; solo lectura la recibe en null', async () => {
    await t.admin`
      insert into public.contact_avatars (tenant_id, lead_id, status, thumb_key)
      values (${A.tenantId}, ${leadA}, 'ready', 'avatars/miniatura-thumb.webp')
      on conflict do nothing`
    const created = await agentA.post<EscalationCreateResult>('/v1/escalations', {
      leadId: leadA,
      reason: `Foto del cliente ${uniq()}`,
    })
    expect(created.status).toBe(201)
    const id = created.body.data.id
    type Item = { id: string; lead: { avatarUrl: string | null } }
    const asAgent = await agentA.get<{ items: Item[] }>('/v1/escalations?pageSize=100')
    const row = asAgent.body.data.items.find((e) => e.id === id)
    expect(row?.lead.avatarUrl).toMatch(new RegExp(`^/v1/leads/${leadA}/avatar\\?v=`))
    const detail = await agentA.get<Item>(`/v1/escalations/${id}`)
    expect(detail.body.data.lead.avatarUrl).toMatch(/\/avatar\?v=/)

    const asReader = await readerA.get<Item>(`/v1/escalations/${id}`)
    expect(asReader.body.data.lead.avatarUrl).toBeNull()
    const readerList = await readerA.get<{ items: Item[] }>('/v1/escalations?pageSize=100')
    expect(readerList.body.data.items.find((e) => e.id === id)?.lead.avatarUrl).toBeNull()
  })

  it('el historial trae la foto de quien actuó (null si no tiene)', async () => {
    const created = await agentA.post<EscalationCreateResult>('/v1/escalations', {
      leadId: leadA,
      reason: `Historial con foto ${uniq()}`,
    })
    type Detail = { history: { by: string | null; by_avatar_url?: string | null }[] }
    const detail = await agentA.get<Detail>(`/v1/escalations/${created.body.data.id}`)
    const mine = detail.body.data.history.find((h) => h.by === agentAId)
    expect(mine).toBeTruthy()
    expect(mine?.by_avatar_url ?? null).toBeNull()
  })
})
