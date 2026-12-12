import type {
  ApiKeyCreated,
  BillingOverview,
  DashboardStats,
  InboxCounts,
  InboxPage,
  LeadBoard,
  LeadDetail,
  LeadListItem,
  NewChatResult,
  Paginated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ReportQueryError, runReportQuery } from '../../../src/db/ops/report-query'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import type { InboundMessage } from '../../../src/integrations/whatsapp'
import { autoDespause } from '../../../src/jobs/automations'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { findTenant } from '../../../src/modules/platform/repo'
import { Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { phone } from '../inbox/inbox.test-helper'
import { addMember } from '../users/team.test-helper'

/*
 * El LEAD nace cuando la persona escribe o responde. Si el equipo escribe primero (chat
 * nuevo de la Bandeja o desde el celular de la línea) nace un CONTACTO: tiene chat, pero no
 * aparece ni cuenta como lead (listado, tablero, búsqueda, dashboard, reportes, plan, plataforma,
 * API pública) hasta que responda; ahí pasa a lead (`lead_since`, `lead.created`, auditoría,
 * plan) con el asistente todavía APAGADO. Dos inmobiliarias y los tres roles.
 */

const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let reader: { client: Client; id: string }
let channelA = ''
let seq = 0

const AUTH = { dataAuthorization: true }

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app, 'Contactos A')
  B = await registerTenant(t.app, 'Contactos B')
  reader = await addMember(t as unknown as IntApp, A.client, 'read_only', 'Lucía Lectura')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
  await connectDefaultChannel(t, B.tenantId, 'evolution')
  await t.admin`update public.whatsapp_numbers set warmup_until = null where tenant_id = ${A.tenantId}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

function msg(o: Partial<InboundMessage> & { from: string }): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: channelA,
    provider: 'evolution',
    replyTo: o.from.slice(1),
    messageId: `T130-${seq}-${Date.now()}`,
    type: 'text',
    text: `mensaje ${seq}`,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Prueba',
    timestamp: new Date(),
    ...o,
  }
}

async function receive(m: InboundMessage) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function flushReplies() {
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const rowOf = async (tenantId: string, p: string) => {
  const [r] = await t.admin<
    { id: string; lead_since: Date | null; created_at: Date; name: string | null; source: string }[]
  >`select id, lead_since, created_at, name, source from public.leads
    where tenant_id = ${tenantId} and phone = ${p}`
  return r ?? null
}

const convOf = async (leadId: string) => {
  const [c] = await t.admin<
    { id: string; bot_paused: boolean; bot_paused_reason: string | null }[]
  >`
    select id, bot_paused, bot_paused_reason from public.conversations where lead_id = ${leadId}
    order by created_at desc limit 1`
  return c
}

const events = (leadId: string, type: string) =>
  t.admin<{ n: number }[]>`select count(*)::int as n from public.outbox_events
    where type = ${type} and payload->>'leadId' = ${leadId}`.then((r) => r[0]?.n ?? 0)

const audits = (leadId: string, action: string) =>
  t.admin<{ actor_type: string }[]>`select actor_type from public.audit_log
    where entity_id = ${leadId} and action = ${action}`

const listed = async (c: Client, p: string) => {
  const res = await c.get<Paginated<LeadListItem>>(`/v1/leads?search=${p.slice(1)}`)
  return res.body.data.items.map((i) => i.id)
}

const boardIds = async (c: Client) => {
  const res = await c.get<LeadBoard>('/v1/leads/board?perColumn=50')
  return res.body.data.columns.flatMap((col) => col.items.map((i) => i.id))
}

const usage = async () =>
  (await A.client.get<BillingOverview>('/v1/billing')).body.data.usage.leadsThisMonth
const leadTotal = async () =>
  (await A.client.get<DashboardStats>('/v1/dashboard/stats')).body.data.leads.total

async function newChat(p: string, text = 'Hola, te escribe tu asesor') {
  const res = await A.client.post<NewChatResult>('/v1/inbox/new-chat', { phone: p, text, ...AUTH })
  expect(res.status).toBe(201)
  return res.body.data
}

describe('chat nuevo del CRM → CONTACTO', () => {
  it('no aparece ni cuenta como lead; la Bandeja lo marca y lo filtra', async () => {
    const before = { usage: await usage(), total: await leadTotal() }
    const p = phone()
    const out = await newChat(p)
    expect(out.contactCreated).toBe(true)
    const row = await rowOf(A.tenantId, p)
    expect(row).toMatchObject({ lead_since: null, source: 'advisor' })

    expect(await listed(A.client, p)).toEqual([])
    expect(await boardIds(A.client)).not.toContain(out.leadId)
    expect(await usage()).toBe(before.usage)
    expect(await leadTotal()).toBe(before.total)
    expect(await events(out.leadId, 'lead.created')).toBe(0)
    expect(await audits(out.leadId, 'contact.created')).toEqual([{ actor_type: 'user' }])
    expect(await audits(out.leadId, 'lead.created')).toEqual([])

    // Su ficha (si se abre) dice que aún no es lead.
    const detail = await A.client.get<LeadDetail>(`/v1/leads/${out.leadId}`)
    expect(detail.status).toBe(200)
    expect(detail.body.data).toMatchObject({ isContact: true, leadSince: null })

    // Bandeja: etiqueta y filtro «Sin respuesta».
    const only = await A.client.get<InboxPage>('/v1/inbox?contacts=true')
    const item = only.body.data.items.find((i) => i.conversationId === out.conversationId)
    expect(item?.lead.isContact).toBe(true)
    expect(only.body.data.items.every((i) => i.lead.isContact)).toBe(true)
    const rest = await A.client.get<InboxPage>('/v1/inbox?contacts=false')
    expect(rest.body.data.items.map((i) => i.conversationId)).not.toContain(out.conversationId)
    const counts = await A.client.get<InboxCounts>('/v1/inbox/counts')
    expect(counts.body.data.contacts).toBeGreaterThanOrEqual(1)
  })

  it('el cliente responde → lead (lead_since, lead.created, auditoría, plan) y el asistente sigue apagado', async () => {
    const p = phone()
    const out = await newChat(p)
    const before = { usage: await usage(), total: await leadTotal() }
    const runs = ai.runs.length
    await receive(msg({ from: p, text: 'Hola, sí me interesa' }))
    await flushReplies()

    const row = await rowOf(A.tenantId, p)
    expect(row?.id).toBe(out.leadId)
    expect(row?.lead_since).not.toBeNull()
    expect(row?.created_at.getTime()).toBe(row?.lead_since?.getTime())
    expect(await events(out.leadId, 'lead.created')).toBe(1)
    expect(await audits(out.leadId, 'lead.created')).toEqual([{ actor_type: 'system' }])
    expect(await convOf(out.leadId)).toMatchObject({
      id: out.conversationId,
      bot_paused: true,
      bot_paused_reason: 'human_started',
    })
    expect(ai.runs.length).toBe(runs)

    expect(await listed(A.client, p)).toEqual([out.leadId])
    expect(await usage()).toBe(before.usage + 1)
    expect(await leadTotal()).toBe(before.total + 1)
    const detail = await A.client.get<LeadDetail>(`/v1/leads/${out.leadId}`)
    expect(detail.body.data).toMatchObject({ isContact: false })

    // Otro mensaje no lo vuelve a "crear".
    await receive(msg({ from: p, text: '¿Sigues ahí?' }))
    expect(await events(out.leadId, 'lead.created')).toBe(1)
  })

  it('el cliente escribe primero → lead inmediato y el asistente responde (como siempre)', async () => {
    const p = phone()
    const runs = ai.runs.length
    await receive(msg({ from: p, text: 'Busco apartamento en Chía' }))
    await flushReplies()
    const row = await rowOf(A.tenantId, p)
    expect(row?.lead_since).not.toBeNull()
    expect(row?.source).toBe('whatsapp')
    expect(await events(row?.id ?? '', 'lead.created')).toBe(1)
    expect(ai.runs.length).toBe(runs + 1)
  })

  it('registrar a mano un número que era contacto lo convierte en lead (sin duplicar)', async () => {
    const p = phone()
    const out = await newChat(p)
    const res = await A.client.post<LeadDetail>('/v1/leads', {
      phone: p,
      name: 'Ana Manual',
      ...AUTH,
    })
    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({ id: out.leadId, isContact: false, name: 'Ana Manual' })
    expect(await audits(out.leadId, 'lead.created')).toEqual([{ actor_type: 'user' }])
  })
})

describe('eco del celular (WhatsApp por QR)', () => {
  it('a un desconocido → contacto con su chat, asistente apagado y sin el nombre del negocio', async () => {
    const p = phone()
    await receive(
      msg({
        from: p,
        fromMe: true,
        text: 'Hola, te escribo de la inmobiliaria',
        senderName: 'ARM',
      }),
    )
    const row = await rowOf(A.tenantId, p)
    expect(row).toMatchObject({ lead_since: null, name: null, source: 'advisor' })
    const conv = await convOf(row?.id ?? '')
    expect(conv).toMatchObject({ bot_paused: true, bot_paused_reason: 'human_started' })
    const [m] = await t.admin<{ role: string; human_via_provider: boolean; channel_id: string }[]>`
      select role, human_via_provider, channel_id from public.messages where conversation_id = ${conv?.id ?? ''}`
    expect(m).toEqual({ role: 'assistant', human_via_provider: true, channel_id: channelA })
    expect(await audits(row?.id ?? '', 'contact.created')).toEqual([{ actor_type: 'system' }])
    expect(await listed(A.client, p)).toEqual([])

    // La auto-despausa no lo enciende (espera a una persona).
    await t.admin`update public.tenant_automations set enabled = true, config = '{"hours": 1}'
      where tenant_id = ${A.tenantId} and type = 'auto_despause'`
    await t.admin`update public.conversations set bot_paused_at = now() - interval '3 hours'
      where id = ${conv?.id ?? ''}`
    await autoDespause(t.deps)
    expect((await convOf(row?.id ?? ''))?.bot_paused).toBe(true)
    await t.admin`update public.tenant_automations set enabled = false
      where tenant_id = ${A.tenantId} and type = 'auto_despause'`

    // Responde → lead, con el mismo chat y el asistente apagado.
    await receive(msg({ from: p, text: 'Hola, ¿quién es?', senderName: 'Pedro Cliente' }))
    const after = await rowOf(A.tenantId, p)
    expect(after?.lead_since).not.toBeNull()
    expect(await convOf(row?.id ?? '')).toMatchObject({ id: conv?.id, bot_paused: true })
  })

  it('a un excluido, bloqueado o en un grupo → nada', async () => {
    const excluded = phone()
    await t.admin`insert into public.excluded_contacts (tenant_id, phone, reason)
      values (${A.tenantId}, ${excluded}, 'no escribir')`
    await receive(msg({ from: excluded, fromMe: true, text: 'Hola' }))
    expect(await rowOf(A.tenantId, excluded)).toBeNull()

    const blocked = phone()
    await t.admin`insert into public.contact_blocks (tenant_id, channel, contact_id, reason)
      values (${A.tenantId}, 'whatsapp', ${blocked}, 'spam')`
    await receive(msg({ from: blocked, fromMe: true, text: 'Hola' }))
    expect(await rowOf(A.tenantId, blocked)).toBeNull()

    const group = phone()
    await receive(msg({ from: group, fromMe: true, isGroup: true, text: 'Hola grupo' }))
    expect(await rowOf(A.tenantId, group)).toBeNull()
  })
})

describe('identidad y fusión ', () => {
  it('contacto (teléfono) + lead (número oculto) del mismo cliente → un solo LEAD', async () => {
    const p = phone()
    const lid = `${Date.now()}${seq}`.slice(0, 15)
    await receive(msg({ from: p, fromMe: true, text: 'Hola desde el celular' }))
    const contact = await rowOf(A.tenantId, p)
    const [lead] = await t.admin<{ id: string; lead_since: Date }[]>`
      insert into public.leads (tenant_id, whatsapp_lid, name, created_at)
      values (${A.tenantId}, ${lid}, 'Cliente Oculto', now() - interval '2 days')
      returning id, lead_since`
    await t.admin`update public.leads set lead_since = created_at where id = ${lead?.id ?? ''}`
    // El cliente escribe con su número y su LID: es el mismo.
    await receive(msg({ from: p, waIdentity: { phone: p, lid, bsuid: null }, text: 'Hola' }))
    const rows = await t.admin<{ id: string; lead_since: Date | null }[]>`
      select id, lead_since from public.leads where tenant_id = ${A.tenantId}
        and (phone = ${p} or whatsapp_lid = ${lid})`
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe(contact?.id)
    expect(rows[0]?.lead_since).not.toBeNull()
    // El lead ya existía: no se cuenta ni se avisa otra vez.
    expect(await events(contact?.id ?? '', 'lead.created')).toBe(0)
  })
})

describe('reportes, plataforma y migración', () => {
  it('el chat IA del dashboard y la consola de plataforma no cuentan contactos', async () => {
    const p = phone()
    await newChat(p)
    const ctx = { tenantId: A.tenantId, userId: A.userId, role: 'admin' as const }
    const [all] = await t.admin<{ leads: number; contacts: number }[]>`
      select count(*) filter (where lead_since is not null)::int as leads,
             count(*) filter (where lead_since is null)::int as contacts
      from public.leads where tenant_id = ${A.tenantId}`
    expect(all?.contacts).toBeGreaterThan(0)
    const rows = await runReportQuery(t.deps.dbs.app, ctx, 'select count(*)::int as n from leads')
    expect(rows).toEqual([{ n: all?.leads }])
    await expect(
      runReportQuery(t.deps.dbs.app, ctx, 'select count(*)::int as n from public.leads'),
    ).rejects.toBeInstanceOf(ReportQueryError)
    const tenant = await t.deps.data.withSystem((tx) => findTenant(tx, A.tenantId))
    expect(tenant?.counts.leads).toBe(all?.leads)
  })

  it('0348: las filas que ya existían quedan como lead (desde su alta); un contacto no cambia', async () => {
    const [old] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, created_at)
      values (${B.tenantId}, ${phone()}, now() - interval '30 days') returning id`
    const [contact] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone, lead_since) values (${B.tenantId}, ${phone()}, null)
      returning id`
    const { readFileSync } = await import('node:fs')
    const sql = readFileSync(
      new URL('../../../src/db/migrations/0348_sin_respuesta_contactos_datos.sql', import.meta.url),
      'utf8',
    )
    const update = /UPDATE public\.leads[\s\S]*?;/.exec(sql)?.[0] ?? ''
    expect(update).toContain('SET lead_since = created_at')
    await t.admin.unsafe(update)
    const rows = await t.admin<{ id: string; same: boolean | null }[]>`
      select id, lead_since = created_at as same from public.leads where id in (${old?.id ?? ''}, ${contact?.id ?? ''})`
    expect(rows.find((r) => r.id === old?.id)?.same).toBe(true)
    expect(rows.find((r) => r.id === contact?.id)?.same).toBeNull()
  })
})

describe('permisos y paridad', () => {
  it('solo lectura ve el contacto en la Bandeja; la API key no lo lista; otra inmobiliaria: 404', async () => {
    const p = phone()
    const out = await newChat(p)
    const ro = await reader.client.get<InboxPage>('/v1/inbox?contacts=true')
    const item = ro.body.data.items.find((i) => i.conversationId === out.conversationId)
    expect(item?.lead.isContact).toBe(true)
    expect(item?.lead.phone).toMatch(/•/)
    expect(await listed(reader.client, p)).toEqual([])

    const key = await A.client.post<ApiKeyCreated>('/v1/api-keys', {
      name: 'Lectura',
      scopes: ['*'],
    })
    const viaKey = await new Client(t.app).call<Paginated<LeadListItem>>(
      'GET',
      `/v1/leads?search=${p.slice(1)}`,
      { headers: { Authorization: `Bearer ${key.body.data.key}` } },
    )
    expect(viaKey.status).toBe(200)
    expect(viaKey.body.data.items).toEqual([])

    const other = await B.client.get(`/v1/leads/${out.leadId}`)
    expect(other.status).toBe(404)
    const missing = await B.client.get('/v1/leads/00000000-0000-4000-8000-000000000000')
    expect(other.body).toEqual(missing.body)
  })
})
