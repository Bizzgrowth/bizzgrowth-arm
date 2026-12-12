import type { BlockedContact, BlockResult, InboxPage } from '@inmobiliaria/contracts'
import { blockResultSchema } from '@inmobiliaria/contracts'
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
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { seedConversation } from './inbox.test-helper'

/*
 * Bloquear / desbloquear desde la bandeja: en el proveedor (QR: updateBlockStatus; Meta:
 * block_users) y en el CRM; un bloqueado no entra al pipeline (no se guarda ni lo ve la IA) y no
 * se le puede escribir; Instagram/Messenger solo en el CRM (explicado); lista de bloqueados y
 * desbloqueo desde Configuración; permisos y 2 inmobiliarias.
 */

const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let reader: { client: Client; id: string }
let channelA = ''

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app, 'Bloqueos A')
  B = await registerTenant(t.app, 'Bloqueos B')
  reader = await addMember(t as unknown as IntApp, A.client, 'read_only', 'Raúl Lectura')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

async function inbound(from: string, text: string) {
  const job = serializeInbound({
    tenantId: A.tenantId,
    channelId: channelA,
    provider: 'evolution',
    from,
    replyTo: from.slice(1),
    messageId: `BLK-${Math.random().toString(36).slice(2)}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Contacto',
    timestamp: new Date(),
  })
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...job })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const messagesOf = async (convId: string) => {
  const [r] = await t.admin<{ n: number }[]>`
    select count(*)::int n from public.messages where conversation_id = ${convId}`
  return r?.n ?? 0
}

describe('bloquear por QR', () => {
  it('bloquea en el proveedor y en el CRM; sus mensajes no entran al pipeline ni se le escribe', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    const res = await A.client.post<BlockResult>(`/v1/conversations/${c.convId}/block`, {
      reason: 'Spam',
    })
    expect(res.status).toBe(200)
    expect(blockResultSchema.parse(res.body.data)).toEqual({
      blocked: true,
      providerSynced: true,
      note: null,
    })
    expect(provider.state.blocked.get(c.phone.slice(1))).toBe(true)

    const before = await messagesOf(c.convId)
    const runs = ai.runs.length
    await inbound(c.phone, 'Hola de nuevo')
    expect(await messagesOf(c.convId)).toBe(before)
    expect(ai.runs.length).toBe(runs)

    const reply = await A.client.post(`/v1/conversations/${c.convId}/messages`, { content: 'Hola' })
    expect(reply.status).toBe(409)
    expect(reply.body).toMatchObject({ error: { details: { reason: 'blocked' } } })

    const filtered = await A.client.get<InboxPage>('/v1/inbox?blocked=true')
    expect(filtered.body.data.items.map((i) => i.conversationId)).toEqual([c.convId])
    expect(filtered.body.data.items[0]?.blocked).toBe(true)

    const blocked = await reader.client.get<{ items: BlockedContact[] }>('/v1/inbox/blocked')
    expect(blocked.body.data.items).toHaveLength(1)
    expect(blocked.body.data.items[0]).toMatchObject({
      conversationId: c.convId,
      providerSynced: true,
      reason: 'Spam',
    })
    expect(blocked.body.data.items[0]?.phone).toMatch(/•/)
    expect((await B.client.get<{ items: unknown[] }>('/v1/inbox/blocked')).body.data.items).toEqual(
      [],
    )

    const id = blocked.body.data.items[0]?.id ?? ''
    expect((await reader.client.del(`/v1/inbox/blocked/${id}`)).status).toBe(403)
    expect((await B.client.del(`/v1/inbox/blocked/${id}`)).status).toBe(404)
    const un = await A.client.del<BlockResult>(`/v1/inbox/blocked/${id}`)
    expect(un.body.data).toMatchObject({ blocked: false, providerSynced: true })
    expect(provider.state.blocked.get(c.phone.slice(1))).toBe(false)

    await inbound(c.phone, 'Ya puedo escribir')
    // Entra y el asistente responde (mensaje del cliente + respuesta).
    expect(await messagesOf(c.convId)).toBeGreaterThan(before)
    expect(ai.runs.length).toBe(runs + 1)
  })

  it('si WhatsApp no responde queda bloqueado en el CRM y lo explica', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.contactsDown = true
    const res = await A.client.post<BlockResult>(`/v1/conversations/${c.convId}/block`, {})
    provider.state.contactsDown = false
    expect(res.body.data).toMatchObject({ blocked: true, providerSynced: false })
    expect(res.body.data.note).toBeTruthy()
    const un = await A.client.del<BlockResult>(`/v1/conversations/${c.convId}/block`)
    expect(un.body.data.blocked).toBe(false)
  })
})

describe('Instagram y permisos', () => {
  it('Instagram: solo en el CRM, con la explicación', async () => {
    const c = await seedConversation(t, A.tenantId, { channel: 'instagram' })
    const res = await A.client.post<BlockResult>(`/v1/conversations/${c.convId}/block`, {})
    expect(res.body.data).toMatchObject({ blocked: true, providerSynced: false })
    expect(res.body.data.note).toMatch(/Instagram y Messenger/)
  })

  it('solo lectura no bloquea; otra inmobiliaria recibe el 404 genérico', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    expect((await reader.client.post(`/v1/conversations/${c.convId}/block`, {})).status).toBe(403)
    const foreign = await B.client.post(`/v1/conversations/${c.convId}/block`, {})
    const missing = await B.client.post(`/v1/conversations/${crypto.randomUUID()}/block`, {})
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)
  })
})
