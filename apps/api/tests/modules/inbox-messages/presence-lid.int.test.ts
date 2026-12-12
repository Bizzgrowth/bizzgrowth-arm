import type { RealtimeEvent } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { parseEvolutionWebhook } from '../../../src/integrations/whatsapp'
import { applyPresence } from '../../../src/modules/inbox-messages/presence'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'
import { addMessage } from '../inbox/inbox.test-helper'

/*
 * «escribiendo…» del CLIENTE en la Bandeja con contactos de solo LID y con LID + número.
 * Causa de que no se viera: (1) la suscripción a la presencia se hacía solo al marcar leído un
 * chat CON no leídos; (2) `chatAddress` daba null sin teléfono (solo LID) y nunca se suscribía;
 * (3) con LID + número se suscribía solo al número, y la presencia llega desde el `@lid`.
 */

const provider = fakeProvider('evolution')
const clock = testClock()
let t: TestApp
let A: { tenantId: string; client: Client }
let channelA = ''
let n = 0

async function lead(o: { phone?: string | null; lid?: string | null }) {
  n++
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, whatsapp_lid, name)
    values (${A.tenantId}, ${o.phone ?? null}, ${o.lid ?? null}, ${`Cliente LID ${n}`}) returning id`
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, last_inbound_channel_id)
    values (${A.tenantId}, ${l?.id ?? ''}, ${channelA}) returning id`
  const convId = c?.id ?? ''
  await addMessage(t, A.tenantId, convId, 'user', 'Hola', { minutesAgo: 1, channelId: channelA })
  return convId
}

async function typingOf(presence: { id: string; key?: string }) {
  const events: RealtimeEvent[] = []
  const off = await t.deps.realtime.subscribe(A.tenantId, (e) => events.push(e))
  const parsed = parseEvolutionWebhook({
    event: 'presence.update',
    data: {
      id: presence.id,
      presences: { [presence.key ?? presence.id]: { lastKnownPresence: 'composing' } },
    },
  })
  await applyPresence(t.deps, A.tenantId, parsed.presence ?? [])
  await new Promise((r) => setTimeout(r, 150))
  await off()
  return events.flatMap((e) => (e.type === 'conversation.typing' ? [e.data] : []))
}

const watched = () => provider.sent.filter((s) => s.kind === 'watch').map((s) => s.to)

async function waitWatch(count: number) {
  const end = Date.now() + 2000
  while (watched().length < count && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const a = await registerTenant(t.app, 'Presencia por LID')
  A = { tenantId: a.tenantId, client: a.client }
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => provider.clear())

describe('«escribiendo…» del cliente con LID', () => {
  it('solo LID: la presencia `@lid` llega a su chat y abrir el chat se suscribe al `@lid`', async () => {
    const conv = await lead({ lid: '15612843692170' })
    expect(await typingOf({ id: '15612843692170@lid' })).toEqual([
      { conversationId: conv, actor: 'customer', state: 'composing' },
    ])
    await A.client.post(`/v1/conversations/${conv}/read`)
    await waitWatch(1)
    expect(watched()).toEqual(['15612843692170@lid'])
  })

  it('LID + número: llega por cualquiera de las dos formas y se suscribe a las dos', async () => {
    const conv = await lead({ phone: '+573001230001', lid: '20000000000001' })
    expect(await typingOf({ id: '20000000000001@lid' })).toContainEqual(
      expect.objectContaining({ conversationId: conv, actor: 'customer' }),
    )
    expect(await typingOf({ id: '573001230001@s.whatsapp.net' })).toContainEqual(
      expect.objectContaining({ conversationId: conv }),
    )
    await A.client.post(`/v1/conversations/${conv}/read`)
    await waitWatch(2)
    expect(watched().sort()).toEqual(['+573001230001', '20000000000001@lid'].sort())
  })

  it('el chat viene por `@lid` y el participante con el número: se encuentra al cliente de solo número', async () => {
    const conv = await lead({ phone: '+573001230002' })
    const parsed = parseEvolutionWebhook({
      event: 'presence.update',
      data: {
        id: '30000000000002@lid',
        presences: { '573001230002@s.whatsapp.net': { lastKnownPresence: 'composing' } },
      },
    })
    expect(parsed.presence).toEqual([
      { jid: '30000000000002@lid', alt: '573001230002@s.whatsapp.net', state: 'composing' },
    ])
    expect(
      await typingOf({ id: '30000000000002@lid', key: '573001230002@s.whatsapp.net' }),
    ).toContainEqual(expect.objectContaining({ conversationId: conv }))
  })

  it('cada mensaje entrante por QR suscribe a la presencia sin que nadie abra el chat', async () => {
    await t.deps.integrations.queue.send(JOB_NAMES.inbound, {
      ...serializeInbound({
        tenantId: A.tenantId,
        channelId: channelA,
        provider: 'evolution',
        from: '40000000000004@lid',
        replyTo: '40000000000004@lid',
        messageId: `LID-IN-${Date.now()}`,
        type: 'text',
        text: 'Hola, ¿siguen disponibles?',
        mediaRef: null,
        fromMe: false,
        isGroup: false,
        buttonPayload: null,
        senderName: 'Anónimo',
        timestamp: new Date(),
        waIdentity: { phone: null, lid: '40000000000004', bsuid: null },
      }),
    })
    await t.queue.runAll((name) => name === JOB_NAMES.inbound)
    await waitWatch(1)
    expect(watched()).toContain('40000000000004@lid')
  })
})
