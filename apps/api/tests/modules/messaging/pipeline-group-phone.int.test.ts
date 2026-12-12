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
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * celulares de grupos enmascarados en el monitor. (El eco «280 millones» que  * confirmó como riesgo quedó resuelto en tests/modules/messaging/own-echo.int.test.ts.)
 */

const CLIENT = '+573004445566'
const TEXT = 'Claro que sí. El apartamento 101 tiene 2 habitaciones y cuesta 280 millones.'

let t: TestApp
let A: { tenantId: string; channelId: string }
let seq = 0

const provider = fakeProvider('evolution')
const ai = fakeAi(() => ({
  reply_text: TEXT,
  usage: { tokens_in: 100, tokens_out: 20, model: 'fake' },
}))
const clock = testClock()

function msg(over: Partial<InboundMessage> = {}): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `P-${seq}-${Date.now()}`,
    type: 'text',
    text: 'Hola, ¿qué apartamentos tienen?',
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: null,
    timestamp: new Date(),
    ...over,
  }
}

async function receive(m: InboundMessage) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  t.queue.clear()
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
})

describe('B4: celulares de grupos en el monitor', () => {
  it('en un grupo el paso «received» guarda el celular del participante enmascarado; en 1:1, completo', async () => {
    await receive(msg({ isGroup: true, from: '+573005556677', replyTo: '120363@g.us' }))
    await receive(msg({ from: CLIENT }))
    const rows = await t.admin<{ phone: string | null }[]>`
      select phone from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'received' order by logged_at`
    const phones = rows.map((r) => r.phone)
    expect(phones.some((p) => p?.includes('3005556677'))).toBe(false)
    expect(phones).toContain('+57••••••77')
    expect(phones).toContain(CLIENT)
  })
})
