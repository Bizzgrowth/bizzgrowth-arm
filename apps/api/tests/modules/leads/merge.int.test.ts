import type { LeadMergePreview, LeadMergeResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
import { mergeProfiles } from '../../../src/modules/leads/merge'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * / fusión MANUAL de un cliente que escribió por WhatsApp e Instagram. Une historial,
 * memoria del asistente, citas y escalaciones; pide confirmación, queda auditada y nunca es
 * automática. Después, si vuelve a escribir por Instagram, lo atiende el MISMO lead.
 */

const PHONE = '+573004441122'
const IGSID = '9988776655443322'
const provider = fakeProvider('evolution')
const ai = fakeAi(() => ({ reply_text: '¡Hola de nuevo! Sigo con tu búsqueda en Laureles 😊' }))
const clock = testClock()

let t: TestApp
let A: { client: Client; tenantId: string; igChannel: string; waChannel: string }
let B: { client: Client; tenantId: string }
let waLead: string
let igLead: string
let propId: string

async function seedLead(sql: TestApp['admin'], tenantId: string, values: Record<string, unknown>) {
  const [l] = await sql<{ id: string }[]>`insert into public.leads ${sql(values)} returning id`
  const leadId = l?.id ?? ''
  const [c] = await sql<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${tenantId}, ${leadId}) returning id`
  return { leadId, conversationId: c?.id ?? '' }
}

async function addMessages(conversationId: string, tenantId: string, texts: string[]) {
  for (const [i, content] of texts.entries()) {
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
      values (${tenantId}, ${conversationId}, ${i % 2 ? 'assistant' : 'user'}, ${content},
              now() - ${`${60 - i} minutes`}::interval)`
  }
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = { client: a.client, tenantId: a.tenantId, igChannel: '', waChannel: '' }
  B = { client: b.client, tenantId: b.tenantId }
  A.waChannel = await connectDefaultChannel(t, A.tenantId)
  const [ig] = await t.admin<{ id: string }[]>`
    insert into public.whatsapp_channels (tenant_id, channel_type, provider, name, status, external_id, is_default)
    values (${A.tenantId}, 'instagram', 'instagram', 'Instagram', 'connected', '17841400000000009', true)
    returning id`
  A.igChannel = ig?.id ?? ''
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, zone)
    values (${A.tenantId}, 'Apto Laureles', 'apartment', 'rent', 2500000, 'Medellín', 'Antioquia', 'Laureles') returning id`
  propId = p?.id ?? ''

  // Cliente por WhatsApp: historial, memoria, cita y escalación.
  const wa = await seedLead(t.admin, A.tenantId, {
    tenant_id: A.tenantId,
    phone: PHONE,
    name: 'Laura Gómez',
    status: 'qualified',
    score: 40,
    tags: ['arriendo'],
  })
  waLead = wa.leadId
  await addMessages(wa.conversationId, A.tenantId, ['Busco arriendo en Laureles', '¡Claro!'])
  await t.admin`insert into public.lead_memory (lead_id, tenant_id, summary, profile)
    values (${waLead}, ${A.tenantId}, 'Busca arriendo en Laureles, 2,5 M.', ${t.admin.json({ budget_max: 2500000, zones: ['Laureles'] })})`
  await t.admin`insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
    values (${A.tenantId}, ${waLead}, ${propId}, now() + interval '3 days', 'scheduled')`
  await t.admin`insert into public.escalations (tenant_id, lead_id, reason, priority, status, origin)
    values (${A.tenantId}, ${waLead}, 'user_request', 'normal', 'open', 'automatic')`

  // El mismo cliente por Instagram (otro lead): historial, memoria y una propiedad vista.
  const ig2 = await seedLead(t.admin, A.tenantId, {
    tenant_id: A.tenantId,
    channel: 'instagram',
    channel_user_id: IGSID,
    channel_handle: '@laura.g',
    contact_channel_id: A.igChannel,
    source: 'instagram',
    score: 65,
    tags: ['instagram'],
    notes: 'Escribió por una historia',
  })
  igLead = ig2.leadId
  await addMessages(ig2.conversationId, A.tenantId, [
    'Hola, vi la historia',
    'Hola 👋',
    'Tengo mascota',
  ])
  await t.admin`insert into public.lead_memory (lead_id, tenant_id, summary, profile)
    values (${igLead}, ${A.tenantId}, 'Tiene un perro; quiere balcón.', ${t.admin.json({ zones: ['Laureles', 'Envigado'], pets: true })})`
  await t.admin`insert into public.lead_property_views (tenant_id, lead_id, property_id, source)
    values (${A.tenantId}, ${igLead}, ${propId}, 'whatsapp_bot')`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('fusión manual de leads (WhatsApp + Instagram)', () => {
  it('vista previa: qué se mueve y avisos, sin escribir nada', async () => {
    const r = await A.client.post<LeadMergePreview>(`/v1/leads/${waLead}/merge/preview`, {
      sourceLeadId: igLead,
    })
    expect(r.status).toBe(200)
    expect(r.body.data.target).toMatchObject({ id: waLead, channel: 'whatsapp', phone: PHONE })
    expect(r.body.data.source).toMatchObject({
      id: igLead,
      channel: 'instagram',
      channelHandle: '@laura.g',
    })
    expect(r.body.data.moves).toEqual({
      conversations: 1,
      messages: 3,
      appointments: 0,
      escalations: 0,
      propertyViews: 1,
      memory: true,
    })
    expect(r.body.data.warnings.join(' ')).toContain('Estados distintos')
    const [still] = await t.admin`select id from public.leads where id = ${igLead}`
    expect(still).toBeTruthy()
  })

  it('exige confirmación explícita; consigo mismo 400; lead de otro tenant = mismo 404', async () => {
    const noConfirm = await A.client.post(`/v1/leads/${waLead}/merge`, { sourceLeadId: igLead })
    expect(noConfirm.status).toBe(400)
    const self = await A.client.post(`/v1/leads/${waLead}/merge`, {
      sourceLeadId: waLead,
      confirm: true,
    })
    expect(self.status).toBe(400)
    const other = await A.client.post(`/v1/leads/${waLead}/merge/preview`, {
      sourceLeadId: '00000000-0000-4000-8000-000000000000',
    })
    expect(other.status).toBe(404)
    const cross = await B.client.post(`/v1/leads/${waLead}/merge`, {
      sourceLeadId: igLead,
      confirm: true,
    })
    expect(cross.status).toBe(404)
    expect((await t.admin`select id from public.leads where id = ${igLead}`).length).toBe(1)
  })

  it('une historial, memoria, citas, escalaciones y vistas; audita y deja el alias', async () => {
    const r = await A.client.post<LeadMergeResult>(`/v1/leads/${waLead}/merge`, {
      sourceLeadId: igLead,
      confirm: true,
    })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ leadId: waLead, mergedLeadId: igLead })
    expect(await t.admin`select id from public.leads where id = ${igLead}`).toHaveLength(0)
    const [lead] = await t.admin<
      { score: number; tags: string[]; notes: string; channel_handle: string; status: string }[]
    >`select score, tags, notes, channel_handle, status from public.leads where id = ${waLead}`
    expect(lead).toMatchObject({ score: 65, status: 'qualified', channel_handle: '@laura.g' })
    expect(lead?.tags.sort()).toEqual(['arriendo', 'instagram'])
    expect(lead?.notes).toContain('[Unido desde Instagram] Escribió por una historia')

    const [msgs] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.messages m
      join public.conversations c on c.id = m.conversation_id where c.lead_id = ${waLead}`
    expect(msgs?.n).toBe(5)
    const [mem] = await t.admin<{ summary: string; profile: Record<string, unknown> }[]>`
      select summary, profile from public.lead_memory where lead_id = ${waLead}`
    expect(mem?.summary).toContain('Busca arriendo en Laureles')
    expect(mem?.summary).toContain('Tiene un perro')
    expect(mem?.profile).toEqual({
      budget_max: 2500000,
      zones: ['Laureles', 'Envigado'],
      pets: true,
    })
    expect(
      await t.admin`select id from public.appointments where lead_id = ${waLead}`,
    ).toHaveLength(1)
    expect(await t.admin`select id from public.escalations where lead_id = ${waLead}`).toHaveLength(
      1,
    )
    expect(
      await t.admin`select id from public.lead_property_views where lead_id = ${waLead}`,
    ).toHaveLength(1)

    const [alias] = await t.admin<
      { channel: string; channel_user_id: string; merged_by: string }[]
    >`
      select channel, channel_user_id, merged_by from public.lead_merges where primary_lead_id = ${waLead}`
    expect(alias).toMatchObject({ channel: 'instagram', channel_user_id: IGSID })
    expect(alias?.merged_by).toBeTruthy()
    const [log] = await t.admin<{ diff: { mergedLeadId: string; moved: { messages: number } } }[]>`
      select diff from public.audit_log where tenant_id = ${A.tenantId} and action = 'lead.merged'`
    expect(log?.diff).toMatchObject({ mergedLeadId: igLead, moved: { messages: 3 } })

    const hist = await A.client.get<{ items: { channelHandle: string; mergedBy: string }[] }>(
      `/v1/leads/${waLead}/merges`,
    )
    expect(hist.body.data.items).toEqual([
      expect.objectContaining({
        channel: 'instagram',
        channelHandle: '@laura.g',
        mergedBy: 'Admin Prueba',
      }),
    ])
    // Otro tenant no ve el historial (mismo 404).
    expect((await B.client.get(`/v1/leads/${waLead}/merges`)).status).toBe(404)
  })

  it('cuando vuelve a escribir por Instagram, lo atiende el MISMO lead con toda su memoria', async () => {
    const m: InboundMessage = {
      tenantId: A.tenantId,
      channelId: A.igChannel,
      channelType: 'instagram',
      provider: 'instagram',
      from: IGSID,
      replyTo: IGSID,
      messageId: `mid-merge-${Date.now()}`,
      type: 'text',
      text: '¿Siguen teniendo opciones con balcón?',
      mediaRef: null,
      fromMe: false,
      isGroup: false,
      buttonPayload: null,
      senderName: null,
      timestamp: new Date(),
    }
    await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
    await t.queue.runAll((n) => n === JOB_NAMES.inbound)
    clock.set(new Date(Date.now() + 60_000))
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    // Ningún lead nuevo para ese IGSID.
    expect(
      await t.admin`select id from public.leads where tenant_id = ${A.tenantId} and channel_user_id = ${IGSID}`,
    ).toHaveLength(0)
    const req = ai.runs.at(-1)
    expect(req?.lead?.id).toBe(waLead)
    expect(req?.channel?.type).toBe('instagram')
    expect(req?.memory?.summary).toContain('Tiene un perro')
    const history = req?.conversation.messages.map((x) => x.content).join('\n') ?? ''
    expect(history).toContain('Busco arriendo en Laureles')
    // Lo de Instagram que nadie había respondido llega como mensajes pendientes del turno.
    expect(`${history}
${req?.inbound.text}`).toContain('Tengo mascota')
    // La respuesta sale por Instagram al IGSID.
    expect(provider.sent.some((s) => s.kind === 'text' && s.to === IGSID)).toBe(true)
  })
})

describe('mergeProfiles', () => {
  it('sin pérdida: listas sin repetir, el principal gana en lo escalar, completa lo vacío', () => {
    expect(
      mergeProfiles(
        { budget_max: 3, zones: ['A'], city: '', nested: { a: 1 } },
        { budget_max: 9, zones: ['A', 'B'], city: 'Medellín', pets: true, nested: { b: 2 } },
      ),
    ).toEqual({
      budget_max: 3,
      zones: ['A', 'B'],
      city: 'Medellín',
      pets: true,
      nested: { a: 1, b: 2 },
    })
  })
})
