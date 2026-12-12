import type { InboxItem, InboxPage, Message, RealtimeEvent } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { parseEvolutionWebhook } from '../../../src/integrations/whatsapp'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { applyPresence } from '../../../src/modules/inbox-messages/presence'
import { applyMessageUpdates } from '../../../src/modules/inbox-messages/updates'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'
import { addMember } from '../users/team.test-helper'

/*
 * estados en vivo con su hora («Info del mensaje»), reintento de lo no entregado y
 * «escribiendo…» en los dos sentidos (Evolution `PRESENCE_UPDATE`; Meta no lo entrega).
 */

const provider = fakeProvider('evolution')
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let readOnly: Client
let channelA = ''

async function flush() {
  clock.set(new Date(Date.now() + 60_000))
  await dispatchOutbox(t.deps)
}

async function sent(convId: string, content: string): Promise<Message & { wa: string }> {
  const res = await agent.post<Message>(`/v1/conversations/${convId}/messages`, { content })
  expect(res.status).toBe(201)
  await flush()
  const [row] = await t.admin<{ whatsapp_message_id: string }[]>`
    select whatsapp_message_id from public.messages where id = ${res.body.data.id}`
  return { ...res.body.data, wa: row?.whatsapp_message_id ?? '' }
}

async function capture<T>(fn: () => Promise<T>): Promise<{ out: T; events: RealtimeEvent[] }> {
  const events: RealtimeEvent[] = []
  const unsubscribe = await t.deps.realtime.subscribe(A.tenantId, (e) => events.push(e))
  try {
    const out = await fn()
    await new Promise((r) => setTimeout(r, 150))
    return { out, events }
  } finally {
    await unsubscribe()
  }
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  A = await registerTenant(t.app, 'Estados y presencia')
  const app = t as unknown as IntApp
  agent = (await addMember(app, A.client, 'agent', 'Ana Asesora')).client
  readOnly = (await addMember(app, A.client, 'read_only')).client
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => provider.clear())

describe('✓ ✓✓ y leído en vivo', () => {
  it('Evolution: enviado → entregado → leído con su hora y `message.updated` en tiempo real', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const m = await sent(convId, 'Te comparto la ficha')
    const upd = (status: string) =>
      parseEvolutionWebhook({ event: 'messages.update', data: { keyId: m.wa, status } }).updates ??
      []
    const { events } = await capture(async () => {
      await applyMessageUpdates(t.deps, A.tenantId, upd('DELIVERY_ACK'))
      await applyMessageUpdates(t.deps, A.tenantId, upd('READ'))
    })
    expect(
      events.filter((e) => e.type === 'message.updated' && e.data.id === m.id).length,
    ).toBeGreaterThanOrEqual(2)
    const list = await agent.get<{ items: Message[] }>(`/v1/conversations/${convId}/messages`)
    const v = list.body.data.items.find((x) => x.id === m.id)
    expect(v?.deliveryStatus).toBe('read')
    expect(v?.sentAt).toBeTruthy()
    expect(v?.deliveredAt).toBeTruthy()
    expect(v?.readAt).toBeTruthy()

    // la fila de la bandeja (lista y una fila) trae el mismo ✓✓ azul al recargar, y un
    // «entregado» que llegue tarde no lo retrocede.
    await applyMessageUpdates(t.deps, A.tenantId, upd('DELIVERY_ACK'))
    const one = await A.client.get<InboxItem>(`/v1/inbox/${convId}`)
    expect(one.body.data.lastMessage?.deliveryStatus).toBe('read')
    const page = await A.client.get<InboxPage>('/v1/inbox?limit=100')
    const row = [...page.body.data.pinned, ...page.body.data.items].find(
      (i) => i.conversationId === convId,
    )
    expect(row?.lastMessage?.role).toBe('assistant')
    expect(row?.lastMessage?.deliveryStatus).toBe('read')
  })

  it('Meta: `statuses[]` también alimenta los ✓✓ (leído sin entregado previo marca las dos horas)', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const m = await sent(convId, 'Hola')
    await applyMessageUpdates(t.deps, A.tenantId, [{ kind: 'status', id: m.wa, status: 'read' }])
    const [row] = await t.admin<{ delivered_at: Date | null; read_at: Date | null }[]>`
      select delivered_at, read_at from public.messages where id = ${m.id}`
    expect(row?.delivered_at).toBeInstanceOf(Date)
    expect(row?.read_at).toBeInstanceOf(Date)
  })
})

describe('⚠ no entregado → reintentar', () => {
  it('vuelve a salir por la vía (mismo mensaje); solo lectura 403; lo ya enviado 409', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const res = await agent.post<Message>(`/v1/conversations/${convId}/messages`, {
      content: 'Mensaje que falla',
    })
    // El canal lo rechazó (p. ej. el webhook de estado de Meta con error): queda `failed`.
    await t.admin`update public.messages set delivery_status = 'failed' where id = ${res.body.data.id}`
    await t.admin`update public.outbox_events set processed_at = now() where processed_at is null`
    const ro = await readOnly.post(`/v1/conversations/${convId}/messages/${res.body.data.id}/retry`)
    expect(ro.status).toBe(403)
    provider.clear()
    const retry = await agent.post<Message>(
      `/v1/conversations/${convId}/messages/${res.body.data.id}/retry`,
    )
    expect(retry.status).toBe(200)
    expect(retry.body.data.deliveryStatus).toBe('pending')
    await flush()
    expect(provider.sent.find((s) => s.kind === 'text')?.text).toBe('Mensaje que falla')
    const [after] = await t.admin<{ delivery_status: string; n: number }[]>`
      select delivery_status, (select count(*)::int from public.messages
        where conversation_id = ${convId} and content = 'Mensaje que falla') as n
      from public.messages where id = ${res.body.data.id}`
    expect(after).toMatchObject({ delivery_status: 'sent', n: 1 })
    const again = await agent.post(`/v1/conversations/${convId}/messages/${res.body.data.id}/retry`)
    expect(again.status).toBe(409)
  })
})

describe('«escribiendo…»', () => {
  it('el asesor escribe → el cliente lo ve (Evolution); apagado en Configuración no sale; solo lectura 403', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const res = await agent.post<{ sent: boolean }>(`/v1/conversations/${convId}/typing`)
    expect(res.body.data.sent).toBe(true)
    expect(provider.sent.filter((s) => s.kind === 'presence')).toHaveLength(1)
    // Limitado: otro toque en menos de 4 s no vuelve a llamar.
    const twice = await agent.post<{ sent: boolean }>(`/v1/conversations/${convId}/typing`)
    expect(twice.body.data.sent).toBe(false)
    expect((await readOnly.post(`/v1/conversations/${convId}/typing`)).status).toBe(403)
    await A.client.patch('/v1/tenant', { settings: { inbox: { share_typing: false } } })
    try {
      const other = await seedConversation(t, A.tenantId, { channelId: channelA })
      const off = await agent.post<{ sent: boolean }>(`/v1/conversations/${other.convId}/typing`)
      expect(off.body.data.sent).toBe(false)
    } finally {
      await A.client.patch('/v1/tenant', { settings: { inbox: { share_typing: true } } })
    }
  })

  it('el cliente escribe → `conversation.typing` (PRESENCE_UPDATE); abrir el chat suscribe sin mostrarle nada', async () => {
    const { convId, phone } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const jid = `${phone.slice(1)}@s.whatsapp.net`
    const parsed = parseEvolutionWebhook({
      event: 'presence.update',
      data: { id: jid, presences: { [jid]: { lastKnownPresence: 'composing' } } },
    })
    expect(parsed.presence).toEqual([{ jid, state: 'composing' }])
    const { out, events } = await capture(() =>
      applyPresence(t.deps, A.tenantId, parsed.presence ?? []),
    )
    expect(out).toBe(1)
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'conversation.typing',
        data: { conversationId: convId, actor: 'customer', state: 'composing' },
      }),
    )
    // Grupos y desconocidos: nada.
    expect(
      await applyPresence(t.deps, A.tenantId, [
        { jid: '573009999999@s.whatsapp.net', state: 'composing' },
      ]),
    ).toBe(0)
    await agent.post(`/v1/conversations/${convId}/read`)
    await new Promise((r) => setTimeout(r, 300))
    expect(provider.sent.find((s) => s.kind === 'watch')?.to).toBeTruthy()
    expect(provider.sent.filter((s) => s.kind === 'presence')).toHaveLength(0)
  })
})
