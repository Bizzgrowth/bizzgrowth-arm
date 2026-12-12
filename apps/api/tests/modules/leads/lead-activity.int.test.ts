import {
  type ApiKeyCreated,
  type AppointmentItem,
  appointmentItemSchema,
  type LeadBoard,
  type LeadDetail,
  type LeadListItem,
  leadDetailSchema,
  leadListItemSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { botCtx } from '../../../src/modules/messaging/store'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Leads más visuales y con quién atendió: la foto guardada del contacto en el listado y el
 * detalle (`avatarUrl` + `GET /v1/leads/:id/avatar`) con la paridad de la Bandeja (solo lectura y
 * API keys sin foto; otra inmobiliaria, inexistente o sin foto = el mismo 404), «Atendido por»
 * (Empleado IA, persona o ambos, con filtro y conteos), quién cambió el estado (panel, Empleado
 * IA, API key; no se puede falsear) y quién agendó cada cita.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: { client: Client; id: string }
let reader: { client: Client; id: string }
let bearer = ''

/** Petición con la API key `*` del admin de A (actúa como asesor; sin cookie). */
const withKey = <T = unknown>(method: string, url: string, json?: unknown) =>
  new Client(t.app).call<T>(method, url, { json, headers: { Authorization: `Bearer ${bearer}` } })

let seq = 0
const phone = () => `312${String(1_000_000 + Math.floor(Math.random() * 8_000_000) + seq++)}`
const MISSING = '00000000-0000-4000-8000-000000000000'

async function createLead(c: Client, name: string) {
  const res = await c.post<LeadDetail>('/v1/leads', {
    dataAuthorization: true,
    phone: phone(),
    name,
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.data
}

async function conversationOf(leadId: string) {
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A.tenantId}, ${leadId})
    returning id`
  return c?.id ?? ''
}

/** Saliente: del Empleado IA (sin usuario), de una persona (`sender`) o desde la app (`app`). */
async function reply(
  convId: string,
  o: { sender?: string; app?: boolean; minutesAgo: number },
): Promise<void> {
  const at = new Date(Date.now() - o.minutesAgo * 60_000).toISOString()
  await t.admin`insert into public.messages
      (tenant_id, conversation_id, role, content, sender_user_id, human_via_provider, created_at)
    values (${A.tenantId}, ${convId}, 'assistant', 'Respuesta', ${o.sender ?? null},
      ${o.app ?? false}, ${at}::timestamptz)`
}

const detail = async (c: Client, id: string) => {
  const res = await c.get<LeadDetail>(`/v1/leads/${id}`)
  expect(res.status).toBe(200)
  return leadDetailSchema.parse(res.body.data)
}

async function listed(c: Client, query: string) {
  const res = await c.get<Paginated<LeadListItem>>(`/v1/leads?pageSize=100&${query}`)
  expect(res.status, JSON.stringify(res.body)).toBe(200)
  return res.body.data.items.map((i) => leadListItemSchema.parse(i))
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Atendido A ${uniq()}`)
  B = await registerTenant(t.app, `Atendido B ${uniq()}`)
  agent = await addMember(t, A.client, 'agent', 'Ana Asesora')
  reader = await addMember(t, A.client, 'read_only', 'Rita Lectura')
  const key = await A.client.post<ApiKeyCreated>('/v1/api-keys', {
    name: `Integración ${uniq()}`,
    scopes: ['*'],
  })
  expect(key.status).toBe(201)
  bearer = key.body.data.key
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('foto de perfil del contacto en Leads', () => {
  let withPhoto: LeadDetail
  let withoutPhoto: LeadDetail
  let thumbUrl = ''

  beforeAll(async () => {
    withPhoto = await createLead(A.client, 'Camila Foto')
    withoutPhoto = await createLead(A.client, 'Sin Foto')
    const key = `${A.tenantId}/contact-avatars/${withPhoto.id}/abc-thumb.webp`
    const full = `${A.tenantId}/contact-avatars/${withPhoto.id}/abc-full.webp`
    await t.deps.storage.put(key, new TextEncoder().encode('RIFF-thumb'), 'image/webp')
    await t.deps.storage.put(full, new TextEncoder().encode('RIFF-full-grande'), 'image/webp')
    await t.admin`insert into public.contact_avatars (tenant_id, lead_id, status, thumb_key, full_key)
      values (${A.tenantId}, ${withPhoto.id}, 'ready', ${key}, ${full})`
  })

  it('admin y asesor reciben la miniatura versionada y la descargan', async () => {
    const d = await detail(A.client, withPhoto.id)
    expect(d.avatarUrl).toMatch(new RegExp(`^/v1/leads/${withPhoto.id}/avatar\\?v=[0-9a-f]{12}$`))
    thumbUrl = d.avatarUrl ?? ''
    const item = (await listed(agent.client, 'search=Camila')).find((i) => i.id === withPhoto.id)
    expect(item?.avatarUrl).toBe(thumbUrl)
    for (const c of [A.client, agent.client]) {
      const res = await t.app.request(thumbUrl, { headers: { Cookie: c.cookie } })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/webp')
      expect(res.headers.get('cache-control')).toBe('private, max-age=86400')
      expect(await res.text()).toBe('RIFF-thumb')
    }
    const big = await t.app.request(`/v1/leads/${withPhoto.id}/avatar?size=full`, {
      headers: { Cookie: A.client.cookie },
    })
    expect(await big.text()).toBe('RIFF-full-grande')
    expect((await detail(A.client, withoutPhoto.id)).avatarUrl).toBeNull()
  })

  it('solo lectura y API keys no la reciben; ajeno, inexistente o sin foto: el mismo 404', async () => {
    expect((await detail(reader.client, withPhoto.id)).avatarUrl).toBeNull()
    const ro = (await listed(reader.client, 'search=Camila')).find((i) => i.id === withPhoto.id)
    expect(ro?.avatarUrl).toBeNull()
    const viaKey = await withKey<Paginated<LeadListItem>>('GET', '/v1/leads?search=Camila')
    expect(viaKey.status).toBe(200)
    expect(viaKey.body.data.items.find((i) => i.id === withPhoto.id)?.avatarUrl).toBeNull()

    const missing = await A.client.get(`/v1/leads/${MISSING}/avatar`)
    expect(missing.status).toBe(404)
    const cases = [
      await reader.client.get(`/v1/leads/${withPhoto.id}/avatar`),
      await B.client.get(`/v1/leads/${withPhoto.id}/avatar`),
      await A.client.get(`/v1/leads/${withoutPhoto.id}/avatar`),
      await withKey('GET', `/v1/leads/${withPhoto.id}/avatar`),
    ]
    for (const res of cases) {
      expect(res.status).toBe(404)
      expect(res.body).toEqual(missing.body)
    }
  })
})

describe('atendido por', () => {
  let ai: LeadDetail
  let human: LeadDetail
  let mixed: LeadDetail

  beforeAll(async () => {
    ai = await createLead(A.client, 'Solo Robot')
    human = await createLead(A.client, 'Solo Persona')
    mixed = await createLead(A.client, 'Ambos Mixto')
    const cAi = await conversationOf(ai.id)
    await reply(cAi, { minutesAgo: 30 })
    await reply(cAi, { minutesAgo: 20 })
    const cHuman = await conversationOf(human.id)
    await reply(cHuman, { sender: agent.id, minutesAgo: 15 })
    await reply(cHuman, { app: true, minutesAgo: 10 })
    // Mixto: el asesor abrió el chat y luego atendió el Empleado IA (el caso del video).
    const cMixed = await conversationOf(mixed.id)
    await reply(cMixed, { sender: A.userId, minutesAgo: 60 })
    await reply(cMixed, { minutesAgo: 40 })
    await reply(cMixed, { minutesAgo: 30 })
    await reply(cMixed, { minutesAgo: 5 })
    // Un saliente con fecha ANTERIOR suma, pero no pasa a ser «el último».
    await reply(cMixed, { sender: agent.id, minutesAgo: 120 })
  })

  it('los tres casos con proporción, la última respuesta y la última persona', async () => {
    expect((await detail(A.client, ai.id)).handledBy).toEqual({
      kind: 'ai',
      aiReplies: 2,
      humanReplies: 0,
      last: 'ai',
      lastHuman: null,
    })
    const h = await detail(A.client, human.id)
    expect(h.handledBy).toEqual({
      kind: 'human',
      aiReplies: 0,
      humanReplies: 2,
      last: 'human',
      lastHuman: { id: agent.id, fullName: 'Ana Asesora' },
    })
    expect(h.handlers).toEqual([
      { user: { id: agent.id, fullName: 'Ana Asesora' }, replies: 1 },
      { user: null, replies: 1 },
    ])
    const m = await detail(reader.client, mixed.id)
    expect(m.handledBy).toEqual({
      kind: 'mixed',
      aiReplies: 3,
      humanReplies: 2,
      last: 'ai',
      lastHuman: { id: A.userId, fullName: 'Admin Prueba' },
    })
    expect(m.handlers.map((p) => p.user?.fullName).sort()).toEqual(['Admin Prueba', 'Ana Asesora'])
    // Una persona que escribió ANTES de la última respuesta del Empleado IA igual se nombra.
    const late = await createLead(A.client, 'Persona Tardía')
    const cLate = await conversationOf(late.id)
    await reply(cLate, { minutesAgo: 5 })
    await reply(cLate, { sender: agent.id, minutesAgo: 50 })
    expect((await detail(A.client, late.id)).handledBy).toEqual({
      kind: 'mixed',
      aiReplies: 1,
      humanReplies: 1,
      last: 'ai',
      lastHuman: { id: agent.id, fullName: 'Ana Asesora' },
    })
    const fresh = await createLead(A.client, 'Nadie Aún')
    expect(fresh.handledBy).toBeNull()
    expect(fresh.handlers).toEqual([])
  })

  it('el listado y el filtro «Atendido por» (con sus conteos) usan lo mismo', async () => {
    const ids = (items: LeadListItem[]) => items.map((i) => i.id)
    const onlyAi = ids(await listed(A.client, 'handledBy=ai'))
    expect(onlyAi).toContain(ai.id)
    expect(onlyAi).not.toContain(human.id)
    expect(onlyAi).not.toContain(mixed.id)
    expect(ids(await listed(A.client, 'handledBy=human'))).toEqual([human.id])
    const both = ids(await listed(agent.client, 'handledBy=mixed'))
    expect(both).toContain(mixed.id)
    expect(both).not.toContain(ai.id)
    expect(both).not.toContain(human.id)
    const row = (await listed(A.client, 'search=Mixto')).find((i) => i.id === mixed.id)
    expect(row?.handledBy?.kind).toBe('mixed')
    const board = await A.client.get<LeadBoard>('/v1/leads/board?perColumn=1&handledBy=human')
    expect(board.body.data.columns.reduce((n, c) => n + c.total, 0)).toBe(1)
    const bad = await A.client.get('/v1/leads?handledBy=robot')
    expect(bad.status).toBe(400)
  })
})

describe('quién cambió el estado', () => {
  it('panel, Empleado IA y API key; otro cambio lo conserva y no se puede falsear', async () => {
    const lead = await createLead(A.client, 'Estado Cambiante')
    expect(lead.statusChange).toMatchObject({
      source: 'staff',
      actor: { id: A.userId, fullName: 'Admin Prueba' },
    })

    await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      tx.execute(sql`update public.leads set status = 'interested' where id = ${lead.id}`),
    )
    const byBot = await detail(reader.client, lead.id)
    expect(byBot.status).toBe('interested')
    expect(byBot.statusChange).toMatchObject({ source: 'assistant', actor: null })

    // Editar otra cosa conserva lo anotado; un UPDATE directo no lo puede cambiar.
    await agent.client.patch(`/v1/leads/${lead.id}`, { notes: 'Llamar el lunes' })
    await t.deps.data.withTenant({ tenantId: A.tenantId, userId: agent.id, role: 'agent' }, (tx) =>
      tx.execute(sql`update public.leads set status_changed_source = 'portal',
          status_changed_at = now() - interval '9 days' where id = ${lead.id}`),
    )
    expect((await detail(A.client, lead.id)).statusChange).toEqual(byBot.statusChange)

    const moved = await agent.client.patch<LeadDetail>(`/v1/leads/${lead.id}/status`, {
      status: 'negotiating',
    })
    expect(moved.status).toBe(200)
    expect(moved.body.data.statusChange).toMatchObject({
      source: 'staff',
      actor: { id: agent.id, fullName: 'Ana Asesora' },
    })
    expect(Date.parse(moved.body.data.statusChange?.at ?? '')).toBeGreaterThan(
      Date.parse(byBot.statusChange?.at ?? ''),
    )

    const viaKey = await withKey<LeadDetail>('PATCH', `/v1/leads/${lead.id}/status`, {
      status: 'won',
    })
    expect(viaKey.status, JSON.stringify(viaKey.body)).toBe(200)
    expect(viaKey.body.data.statusChange).toMatchObject({
      source: 'api',
      actor: { id: A.userId, fullName: 'Admin Prueba' },
    })
  })
})

describe('quién agendó la cita', () => {
  it('Empleado IA sin nombre; una persona del equipo con su nombre', async () => {
    const lead = await createLead(A.client, 'Cita Agendada')
    const when = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
    await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      tx.execute(sql`insert into public.appointments (tenant_id, lead_id, scheduled_at)
        values (${A.tenantId}, ${lead.id}, ${when(3)}::timestamptz)`),
    )
    await t.deps.data.withTenant({ tenantId: A.tenantId, userId: agent.id, role: 'agent' }, (tx) =>
      tx.execute(sql`insert into public.appointments (tenant_id, lead_id, scheduled_at)
        values (${A.tenantId}, ${lead.id}, ${when(5)}::timestamptz)`),
    )
    const res = await reader.client.get<Paginated<AppointmentItem>>(
      `/v1/appointments?leadId=${lead.id}&sort=scheduledAt&order=asc`,
    )
    expect(res.status).toBe(200)
    const items = res.body.data.items.map((i) => appointmentItemSchema.parse(i))
    expect(items.map((i) => i.lastChange)).toEqual([
      expect.objectContaining({ kind: 'created', source: 'assistant', actor: null }),
      expect.objectContaining({
        kind: 'created',
        source: 'staff',
        actor: { id: agent.id, fullName: 'Ana Asesora' },
      }),
    ])
  })
})
