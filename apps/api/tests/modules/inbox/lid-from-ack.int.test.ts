import type { NewChatResult } from '@inmobiliaria/contracts'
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
import { parseEvolutionWebhook } from '../../../src/integrations/whatsapp'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { applyMessageUpdates } from '../../../src/modules/inbox-messages/updates'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'
import { phone } from './inbox.test-helper'

/*
 * Producción,: el asesor abrió «Nuevo chat» a un número y la respuesta llegó
 * solo con el LID (sin `remoteJidAlt`): nació otro lead y otro chat, y el Empleado IA respondió.
 * La confirmación de entrega del mensaje enviado al NÚMERO llega firmada con el LID: con ella el
 * contacto aprende su LID (la respuesta cae en el mismo chat) y, si el duplicado ya existía, se
 * une en UN solo chat con el Empleado IA en pausa.
 */

const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let channelA = ''
let seq = 0

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app, 'LID por confirmación')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
  await t.admin`update public.whatsapp_numbers set warmup_until = null where tenant_id = ${A.tenantId}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const newLid = () => `${Date.now()}${++seq}`.slice(-14)

async function openChat(p: string) {
  const res = await A.client.post<NewChatResult>('/v1/inbox/new-chat', {
    phone: p,
    text: 'Hola, te escribe tu asesor',
    dataAuthorization: true,
  })
  expect(res.status).toBe(201)
  clock.set(new Date(Date.now() + 1000))
  await dispatchOutbox(t.deps)
  const [m] = await t.admin<{ wa: string }[]>`
    select whatsapp_message_id as wa from public.messages
    where conversation_id = ${res.body.data.conversationId}`
  expect(m?.wa).toBeTruthy()
  return { leadId: res.body.data.leadId, convId: res.body.data.conversationId, wa: m?.wa ?? '' }
}

async function ack(wa: string, lid: string) {
  const updates =
    parseEvolutionWebhook({
      event: 'messages.update',
      data: { keyId: wa, remoteJid: `${lid}:47@lid`, fromMe: true, status: 'DELIVERY_ACK' },
    }).updates ?? []
  expect(updates).toEqual([{ kind: 'status', id: wa, status: 'delivered', lid }])
  await applyMessageUpdates(t.deps, A.tenantId, updates)
}

async function replyFromLid(lid: string, text: string) {
  const job = serializeInbound({
    tenantId: A.tenantId,
    channelId: channelA,
    provider: 'evolution',
    from: `${lid}@lid`,
    waIdentity: { phone: null, lid, bsuid: null },
    replyTo: `${lid}@lid`,
    messageId: `LID-${Date.now()}-${++seq}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Carlos C',
    timestamp: new Date(),
  })
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...job })
  await t.queue.runAll((name) => name === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((name) => name === JOB_NAMES.reply)
}

const leadsOf = (p: string, lid: string) =>
  t.admin<{ id: string; phone: string | null; whatsapp_lid: string | null }[]>`
    select id, phone, whatsapp_lid from public.leads
    where tenant_id = ${A.tenantId} and (phone = ${p} or whatsapp_lid = ${lid})`

const convsOf = (leadId: string) =>
  t.admin<{ id: string; bot_paused: boolean; last_message_preview: string | null }[]>`
    select id, bot_paused, last_message_preview from public.conversations
    where lead_id = ${leadId} and deleted_at is null`

describe('el LID llega en la confirmación de entrega', () => {
  it('confirmación ANTES de la respuesta: el contacto aprende su LID y la respuesta cae en el mismo chat', async () => {
    const p = phone()
    const lid = newLid()
    const chat = await openChat(p)
    await ack(chat.wa, lid)
    expect(await leadsOf(p, lid)).toEqual([{ id: chat.leadId, phone: p, whatsapp_lid: lid }])

    const runs = ai.runs.length
    await replyFromLid(lid, 'hola')
    expect(await leadsOf(p, lid)).toHaveLength(1)
    const convs = await convsOf(chat.leadId)
    expect(convs).toHaveLength(1)
    expect(convs[0]).toMatchObject({ id: chat.convId, bot_paused: true })
    const msgs = await t.admin<{ role: string }[]>`
      select role from public.messages where conversation_id = ${chat.convId} order by created_at`
    expect(msgs.map((m) => m.role)).toEqual(['assistant', 'user'])
    // El chat lo abrió una persona: el Empleado IA sigue en pausa y no responde.
    expect(ai.runs.length).toBe(runs)
  })

  it('respuesta ANTES de la confirmación: el duplicado solo-LID se une y queda UN chat en pausa', async () => {
    const p = phone()
    const lid = newLid()
    const chat = await openChat(p)
    await replyFromLid(lid, 'hola, sí me interesa')
    const before = await leadsOf(p, lid)
    expect(before).toHaveLength(2)
    const dup = before.find((l) => l.id !== chat.leadId)
    expect(dup?.phone).toBeNull()
    // Lo que el equipo ya hizo en el chat duplicado (etiqueta y destacado) no se pierde.
    const [dupConv] = await convsOf(dup?.id ?? '')
    const [label] = await t.admin<{ id: string }[]>`
      insert into public.inbox_labels (tenant_id, name) values (${A.tenantId}, ${`Dup ${seq}`})
      returning id`
    await t.admin`insert into public.conversation_labels (conversation_id, label_id, tenant_id)
      values (${dupConv?.id ?? ''}, ${label?.id ?? ''}, ${A.tenantId})`
    const [dupMsg] = await t.admin<{ id: string }[]>`
      select id from public.messages where conversation_id = ${dupConv?.id ?? ''} and role = 'user'`
    await t.admin`insert into public.message_stars (user_id, message_id, conversation_id, tenant_id)
      values (${A.userId}, ${dupMsg?.id ?? ''}, ${dupConv?.id ?? ''}, ${A.tenantId})`

    await ack(chat.wa, lid)
    const [labeled] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.conversation_labels
      where conversation_id = ${chat.convId} and label_id = ${label?.id ?? ''}`
    expect(labeled?.n).toBe(1)
    const [starred] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.message_stars
      where conversation_id = ${chat.convId} and message_id = ${dupMsg?.id ?? ''}`
    expect(starred?.n).toBe(1)
    expect(await leadsOf(p, lid)).toEqual([{ id: chat.leadId, phone: p, whatsapp_lid: lid }])
    const convs = await convsOf(chat.leadId)
    expect(convs).toHaveLength(1)
    expect(convs[0]).toMatchObject({ id: chat.convId, bot_paused: true })
    const msgs = await t.admin<{ role: string; content: string }[]>`
      select role, content from public.messages where conversation_id = ${chat.convId}
      order by created_at`
    expect(msgs[0]).toMatchObject({ role: 'assistant', content: 'Hola, te escribe tu asesor' })
    expect(msgs.some((m) => m.role === 'user' && m.content === 'hola, sí me interesa')).toBe(true)
    expect(convs[0]?.last_message_preview).toBe(msgs.at(-1)?.content.slice(0, 140))

    // Lo que siga escribiendo ya cae en ese chat.
    await replyFromLid(lid, 'sigo por aquí')
    expect(await convsOf(chat.leadId)).toHaveLength(1)
    const last = await t.admin<{ content: string }[]>`
      select content from public.messages where conversation_id = ${chat.convId}
      order by created_at desc limit 1`
    expect(last[0]?.content).toBe('sigo por aquí')
  })

  it('si el contacto ya tiene OTRO LID, una confirmación con un LID distinto no lo cambia', async () => {
    const p = phone()
    const lid = newLid()
    const chat = await openChat(p)
    await ack(chat.wa, lid)
    const other = newLid()
    await ack(chat.wa, other)
    expect(await leadsOf(p, lid)).toEqual([{ id: chat.leadId, phone: p, whatsapp_lid: lid }])
    const [ghost] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.leads where whatsapp_lid = ${other}`
    expect(ghost?.n).toBe(0)
  })

  it('las confirmaciones de mensajes del CLIENTE o sin LID no tocan la identidad', () => {
    const fromClient = parseEvolutionWebhook({
      event: 'messages.update',
      data: { keyId: 'X1', remoteJid: '123456789012@lid', fromMe: false, status: 'READ' },
    }).updates
    expect(fromClient).toEqual([{ kind: 'status', id: 'X1', status: 'read' }])
    const byPhone = parseEvolutionWebhook({
      event: 'messages.update',
      data: {
        keyId: 'X2',
        remoteJid: '573001112233@s.whatsapp.net',
        fromMe: true,
        status: 'DELIVERY_ACK',
      },
    }).updates
    expect(byPhone).toEqual([{ kind: 'status', id: 'X2', status: 'delivered' }])
  })
})
