import { randomUUID } from 'node:crypto'
import {
  type LeadDetail,
  type LeadListItem,
  leadDetailSchema,
  type Paginated,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * (SEC-28): el asistente NUNCA marca un cliente como ganado o perdido. `update-lead` con
 * `won`/`lost` deja una sugerencia con evidencia (último mensaje real del cliente) que el equipo
 * confirma o descarta desde el panel; los estados intermedios del bot siguen igual.
 */

const SERVICE_KEY = 's'.repeat(40)
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let readerA: Client
let seq = 0

/** Lead con una conversación y un mensaje del cliente (la evidencia). */
async function leadWithChat(text: string) {
  const phone = `+57312${String(1_000_000 + seq++)}`
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A.tenantId}, ${phone}, 'Cliente')
    returning id`
  const leadId = lead?.id ?? ''
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A.tenantId}, ${leadId})
    returning id`
  const [msg] = await t.admin<{ id: string }[]>`
    insert into public.messages (tenant_id, conversation_id, role, content, created_at)
    values (${A.tenantId}, ${conv?.id ?? ''}, 'user', ${text}, '2026-11-08T15:30:00Z')
    returning id`
  return { leadId, phone, messageId: msg?.id ?? '' }
}

/** `update-lead` del bot-gateway con el turno del lead (como lo firma el pipeline). */
async function botUpdate(lead: { leadId: string; phone: string }, body: Record<string, unknown>) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A.tenantId, leadId: lead.leadId, conversationId: randomUUID(), phone: lead.phone },
    new Date(),
  )
  const res = await t.app.request('/internal/bot/update-lead', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A.tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: A.tenantId, lead_id: lead.leadId, ...body }),
  })
  return {
    status: res.status,
    body: (await res.json()) as { data: Record<string, unknown> },
  }
}

async function leadRow(id: string) {
  const [row] = await t.admin<{ status: string; notes: string | null }[]>`
    select status, notes from public.leads where id = ${id}`
  return row
}

async function suggestions(leadId: string) {
  return t.admin<
    {
      id: string
      suggested_status: string
      status: string
      reason: string | null
      evidence_text: string | null
      evidence_message_id: string | null
      evidence_at: Date | null
      resolved_by: string | null
    }[]
  >`select id, suggested_status, status, reason, evidence_text, evidence_message_id, evidence_at,
           resolved_by
      from public.lead_close_suggestions where lead_id = ${leadId} order by created_at`
}

const statusEvents = (leadId: string) => t.admin`
  select 1 from public.outbox_events
   where type = 'lead.status_changed' and payload->>'leadId' = ${leadId}`

beforeAll(async () => {
  t = await buildIntApp({ API_SERVICE_KEY: SERVICE_KEY })
  A = await registerTenant(t.app, `Cierres A ${uniq()}`)
  B = await registerTenant(t.app, `Cierres B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('el asistente no cierra leads: sugiere con evidencia', () => {
  it('status won del bot → sugerencia pendiente, el estado NO cambia', async () => {
    const lead = await leadWithChat('Ya firmé la promesa de compraventa con ustedes')
    const res = await botUpdate(lead, { status: 'won', notes: 'Dice que ya compró' })
    expect(res.status).toBe(200)
    expect(res.body.data.close_suggestion).toBe('pending_review')
    const row = await leadRow(lead.leadId)
    expect(row?.status).toBe('new')
    expect(row?.notes).toMatch(/^\[\d{4}-\d{2}-\d{2}\] Empleado IA: Dice que ya compró$/)
    expect(await statusEvents(lead.leadId)).toHaveLength(0)
    const [s] = await suggestions(lead.leadId)
    expect(s).toMatchObject({
      suggested_status: 'won',
      status: 'pending',
      reason: 'Dice que ya compró',
      evidence_text: 'Ya firmé la promesa de compraventa con ustedes',
      evidence_message_id: lead.messageId,
    })
    expect(s?.evidence_at?.toISOString()).toBe('2026-11-08T15:30:00.000Z')
  })

  it('una nueva sugerencia reemplaza la pendiente (una sola por lead)', async () => {
    const lead = await leadWithChat('Al final compré con otra inmobiliaria')
    await botUpdate(lead, { close_suggestion: { status: 'won' } })
    await botUpdate(lead, { close_suggestion: { status: 'lost', reason: 'Compró con otra' } })
    const rows = await suggestions(lead.leadId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      suggested_status: 'lost',
      status: 'pending',
      reason: 'Compró con otra',
    })
  })

  it('los estados intermedios del bot se siguen aplicando', async () => {
    const lead = await leadWithChat('Me interesa negociar el precio')
    const res = await botUpdate(lead, { status: 'negotiating' })
    expect(res.status).toBe(200)
    expect(res.body.data.close_suggestion).toBeUndefined()
    expect((await leadRow(lead.leadId))?.status).toBe('negotiating')
    expect(await statusEvents(lead.leadId)).toHaveLength(1)
    expect(await suggestions(lead.leadId)).toHaveLength(0)
  })
})

describe('el equipo confirma o descarta desde el panel', () => {
  it('se ve en el listado (filtro) y en el detalle con su evidencia', async () => {
    const lead = await leadWithChat('Ya me entregaron las llaves, gracias')
    await botUpdate(lead, { close_suggestion: { status: 'won', reason: 'Recibió llaves' } })
    const list = await A.client.get<Paginated<LeadListItem>>(
      '/v1/leads?closeSuggestion=pending&pageSize=100',
    )
    expect(list.body.data.items.map((l) => l.id)).toContain(lead.leadId)
    const detail = await readerA.get<LeadDetail>(`/v1/leads/${lead.leadId}`)
    const parsed = leadDetailSchema.parse(detail.body.data)
    expect(parsed.closeSuggestion).toMatchObject({
      suggestedStatus: 'won',
      reason: 'Recibió llaves',
      evidence: {
        text: 'Ya me entregaron las llaves, gracias',
        at: '2026-11-08T15:30:00.000Z',
        messageId: lead.messageId,
      },
    })
    // Otra inmobiliaria: el mismo 404 que uno inexistente.
    expect((await B.client.get(`/v1/leads/${lead.leadId}`)).status).toBe(404)
  })

  it('confirmar: lector 403, otra inmobiliaria 404, id viejo 409; asesor → estado aplicado', async () => {
    const lead = await leadWithChat('Ya hicimos la escritura')
    await botUpdate(lead, { close_suggestion: { status: 'won' } })
    const [s] = await suggestions(lead.leadId)
    const sid = s?.id ?? ''
    const path = `/v1/leads/${lead.leadId}/close-suggestion/confirm`
    expect((await readerA.post(path, { suggestionId: sid })).status).toBe(403)
    expect((await B.client.post(path, { suggestionId: sid })).status).toBe(404)
    expect((await agentA.post(path, { suggestionId: randomUUID() })).status).toBe(409)
    expect((await leadRow(lead.leadId))?.status).toBe('new')

    const res = await agentA.post<LeadDetail>(path, { suggestionId: sid })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ status: 'won', closeSuggestion: null })
    expect((await suggestions(lead.leadId))[0]).toMatchObject({ status: 'confirmed' })
    expect((await suggestions(lead.leadId))[0]?.resolved_by).not.toBeNull()
    expect(await statusEvents(lead.leadId)).toHaveLength(1)
    const audits = await t.admin`
      select 1 from public.audit_log
       where entity_id = ${lead.leadId} and action = 'lead.close_confirmed'`
    expect(audits).toHaveLength(1)
    // Ya resuelta: confirmar otra vez → 409.
    expect((await agentA.post(path, { suggestionId: sid })).status).toBe(409)
  })

  it('cerrado por una persona: el bot no lo reabre ni deja más sugerencias', async () => {
    const lead = await leadWithChat('Gracias por todo')
    await t.admin`update public.leads set status = 'lost' where id = ${lead.leadId}`
    const res = await botUpdate(lead, {
      status: 'interested',
      close_suggestion: { status: 'won' },
    })
    expect(res.status).toBe(200)
    expect(res.body.data.close_suggestion).toBeUndefined()
    expect((await leadRow(lead.leadId))?.status).toBe('lost')
    expect(await suggestions(lead.leadId)).toHaveLength(0)
  })

  it('descartar: el lead sigue igual y la sugerencia queda descartada', async () => {
    const lead = await leadWithChat('Lo voy a pensar')
    await botUpdate(lead, { close_suggestion: { status: 'lost' } })
    const [s] = await suggestions(lead.leadId)
    const path = `/v1/leads/${lead.leadId}/close-suggestion/dismiss`
    expect((await readerA.post(path, { suggestionId: s?.id })).status).toBe(403)
    expect((await agentA.post(path, {})).status).toBe(400)
    const res = await agentA.post<LeadDetail>(path, { suggestionId: s?.id })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ status: 'new', closeSuggestion: null })
    expect((await suggestions(lead.leadId))[0]).toMatchObject({ status: 'dismissed' })
    expect(await statusEvents(lead.leadId)).toHaveLength(0)
  })

  it('RLS: la sugerencia no se puede colgar de un lead de otra inmobiliaria', async () => {
    const lead = await leadWithChat('Hola')
    const [other] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone) values (${B.tenantId}, '+573129999999')
      returning id`
    await expect(
      t.admin`insert into public.lead_close_suggestions (tenant_id, lead_id, suggested_status)
              values (${A.tenantId}, ${other?.id ?? ''}, 'won')`,
    ).rejects.toThrow(/no pertenece al tenant/)
    expect(await suggestions(lead.leadId)).toHaveLength(0)
  })
})
