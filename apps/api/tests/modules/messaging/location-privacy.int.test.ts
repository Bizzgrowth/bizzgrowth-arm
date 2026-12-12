import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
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
import { ADDRESS_MASK } from '../../../src/modules/messaging/output-filter'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { visitAt } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * / con `location_precision = approximate` el asistente NUNCA da la dirección exacta
 * (búsqueda, contexto, citas, respuestas, recordatorios): solo zona y ciudad, como el portal.
 * La dirección se comparte solo con la visita CONFIRMADA de ese cliente a esa propiedad.
 */

const SERVICE_KEY = 's'.repeat(40)
const CLIENT = '+573001117766'
const ADDRESS_APPROX = 'Calle 85 # 12-30 Apto 501'
const ADDRESS_EXACT = 'Carrera 43A # 1-50'

const provider = fakeProvider('evolution')
let aiReply: ((text: string) => Record<string, unknown>) | null = null
const ai = fakeAi((req) => aiReply?.(req.inbound.text) ?? {})
const clock = testClock()

let t: TestApp
let A: string
let channelId: string
let leadId: string
let approxId: string
let exactId: string
let seq = 0

async function gateway(
  path: string,
  opts: { body?: unknown; query?: string; turn?: string; method?: string } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${SERVICE_KEY}`,
    'X-Tenant-Id': A,
  }
  if (opts.turn) headers['X-Bot-Turn'] = opts.turn
  const res = await t.app.request(`/internal/bot/${path}${opts.query ?? ''}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, body: (await res.json()) as { data: Record<string, unknown> } }
}

const turn = () =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A, leadId, conversationId: '00000000-0000-4000-8000-000000000000', phone: CLIENT },
    new Date(),
  )

type Prop = { id: string; address: string | null; location_precision: string; zone: string }
const search = async (withTurn = false) => {
  const r = await gateway('search-properties', {
    body: { tenant_id: A, filters: { city: 'bogota' }, limit: 20 },
    ...(withTurn ? { turn: turn() } : {}),
  })
  expect(r.status).toBe(200)
  return new Map((r.body.data.properties as Prop[]).map((p) => [p.id, p]))
}

async function appointment(propertyId: string, status: string) {
  await t.admin`insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
    values (${A}, ${leadId}, ${propertyId}, now() + interval '2 days', ${status})`
}

function inbound(text: string): InboundMessage {
  seq++
  return {
    tenantId: A,
    channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `LOC-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Ubicación',
    timestamp: new Date(),
  }
}

async function converse(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(inbound(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = (await registerTenant(t.app)).tenantId
  channelId = await connectDefaultChannel(t, A)
  const insert = async (title: string, address: string, precision: string) => {
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, zone, address, location_precision, images)
      values (${A}, ${title}, 'apartment', 'sale', 450000000, 'Bogotá', 'Cundinamarca', 'Chicó',
              ${address}, ${precision}, ${['https://cdn.test/a.jpg']}) returning id`
    return p?.id ?? ''
  }
  approxId = await insert('Apto Chicó reservado', ADDRESS_APPROX, 'approximate')
  exactId = await insert('Apto Chicó exacto', ADDRESS_EXACT, 'exact')
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, ${CLIENT}, 'Cliente Ubicación') returning id`
  leadId = l?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  aiReply = null
  await t.admin`delete from public.appointments where tenant_id = ${A}`
})

describe('bot-gateway: la IA no recibe la dirección de una propiedad aproximada', () => {
  it('search-properties: aproximada sin dirección (solo zona/ciudad); exacta con dirección', async () => {
    const props = await search()
    expect(props.get(approxId)).toMatchObject({
      address: null,
      location_precision: 'approximate',
      zone: 'Chicó',
      location_label: 'Chicó, Bogotá',
    })
    expect(props.get(exactId)).toMatchObject({
      address: ADDRESS_EXACT,
      location_precision: 'exact',
    })
    expect(JSON.stringify([...props.values()])).not.toContain('12-30')
  })

  it('con visita agendada (no confirmada) sigue sin dirección; con visita confirmada, sí', async () => {
    await appointment(approxId, 'scheduled')
    expect((await search(true)).get(approxId)?.address).toBeNull()
    let appts = await gateway('get-appointments', { query: `?tenant_id=${A}`, turn: turn() })
    const first = (appts.body.data.appointments as { property: { address: string | null } }[])[0]
    expect(first?.property.address).toBeNull()

    await t.admin`update public.appointments set status = 'confirmed' where tenant_id = ${A}`
    expect((await search(true)).get(approxId)?.address).toBe(ADDRESS_APPROX)
    // Sin credencial de turno (otro llamador) no hay lead: nunca se comparte.
    expect((await search(false)).get(approxId)?.address).toBeNull()
    appts = await gateway('get-appointments', { query: `?tenant_id=${A}`, turn: turn() })
    const confirmed = (appts.body.data.appointments as { property: { address: string } }[])[0]
    expect(confirmed?.property.address).toBe(ADDRESS_APPROX)
  })

  it('create-appointment: la cita recién creada no trae la dirección de una aproximada', async () => {
    const when = visitAt(3)
    const r = await gateway('create-appointment', {
      body: {
        tenant_id: A,
        lead_id: leadId,
        property_id: approxId,
        scheduled_at: when,
      },
      turn: turn(),
    })
    expect([200, 201]).toContain(r.status)
    const appt = r.body.data.appointment as { property: { address: string | null } }
    expect(appt.property.address).toBeNull()
    expect(JSON.stringify(r.body)).not.toContain('12-30')
  })
})

describe('pipeline: filtro de salida y contexto del turno', () => {
  it('si la IA escribe la dirección de una aproximada, se enmascara y queda en el monitor', async () => {
    aiReply = () => ({
      reply_text: `🏠 *Apto Chicó reservado*\n📍 ${ADDRESS_APPROX}, Chicó, Bogotá\n🏠 *Apto Chicó exacto*\n📍 ${ADDRESS_EXACT}, Chicó`,
    })
    await converse('¿dónde quedan?')
    const text = provider.texts().join('\n')
    expect(text).toContain(ADDRESS_MASK)
    expect(text).not.toContain('12-30')
    // La exacta sí sale (igual que en el portal).
    expect(text).toContain(ADDRESS_EXACT)
    const [log] = await t.admin<{ details: { findings: { kind: string }[] } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${A} and step = 'output_filter' order by logged_at desc limit 1`
    expect(log?.details.findings.map((f) => f.kind)).toContain('address')
  })

  it('con la visita confirmada, la dirección de la aproximada sí sale', async () => {
    await appointment(approxId, 'confirmed')
    aiReply = () => ({ reply_text: `Tu visita es en la ${ADDRESS_APPROX}, Chicó. ¡Te esperamos!` })
    await converse('¿me recuerdas la dirección?')
    expect(provider.texts().join('\n')).toContain(ADDRESS_APPROX)
  })

  it('el contexto del turno no reenvía a la IA una dirección guardada antes del cambio', async () => {
    const [conv] = await t.admin<{ id: string }[]>`
      select id from public.conversations where lead_id = ${leadId} order by created_at desc limit 1`
    await t.admin`update public.conversation_context
      set last_search = ${t.admin.json({ shown_properties: [{ id: approxId, title: 'Apto Chicó reservado', address: ADDRESS_APPROX, zone: 'Chicó', city: 'Bogotá' }] })}
      where conversation_id = ${conv?.id ?? ''}`
    aiReply = () => ({ reply_text: 'Queda en Chicó, Bogotá 😊' })
    await converse('¿y la del primero?')
    const req = ai.runs.at(-1)
    expect(JSON.stringify(req?.context)).not.toContain('12-30')
    expect(req?.context.shown_properties?.[0]).toMatchObject({
      id: approxId,
      title: 'Apto Chicó reservado',
    })
    expect(req?.context.shown_properties?.[0]?.address ?? null).toBeNull()
  })
})
