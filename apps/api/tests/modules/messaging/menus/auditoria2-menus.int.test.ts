import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentQuickReplies } from '../../../../src/integrations/ai/client'
import { JOB_NAMES } from '../../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../../src/integrations/testing'
import type { InboundMessage } from '../../../../src/integrations/whatsapp'
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * AUDITORÍA 2 — (mensajes con opciones por QR). H-MENU-DATO: cuando la IA hace una pregunta
 * de DATOS y además ofrece un menú (el «sin menú cuando el cliente da datos» es solo una
 * instrucción del prompt), la respuesta «3» del cliente se toma como la opción 3: el contenido se
 * REEMPLAZA por el título de la opción y la IA nunca recibe el «3» que escribió (`raw` se guarda
 * pero `menuTraceText` no lo incluye).
 */

const CLIENT = '+573004442299'
const provider = fakeProvider('evolution')
let reply = 'Hola'
let quick: AgentQuickReplies | null = null
const ai = fakeAi(() => ({ reply_text: reply, quick_replies: quick }))
const clock = testClock()
let t: TestApp
let A: { tenantId: string; channelId: string }
let seq = 0

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `AUD2-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Auditoría',
    timestamp: new Date(),
  }
}

async function turn(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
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

beforeEach(() => {
  provider.clear()
  t.queue.clear()
})

describe('H-MENU-DATO: un número que responde una pregunta no es una opción', () => {
  it('«3» a «¿cuántas habitaciones necesitas?» llega a la IA como «3»', async () => {
    reply = 'Este es el 302. ¿Cuántas habitaciones necesitas?'
    quick = { menu: 'after_property' }
    await turn('hola, me interesa el 302')
    expect(provider.texts().at(-1)).toContain('3️⃣')
    reply = 'Perfecto.'
    quick = null
    await turn('3')
    const inbound = ai.runs[ai.runs.length - 1]?.inbound.text ?? ''
    // Hoy llega «Hablar con un asesor [eligió la opción …]» y el «3» se pierde.
    expect(inbound).toMatch(/(^|«|\s)3(\s|»|$)/)
  })
})
