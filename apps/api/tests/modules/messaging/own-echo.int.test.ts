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
import { ECHO_RECHECK_SECONDS } from '../../../src/modules/messaging/own-echo'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * ecos del celular del negocio (WhatsApp por QR, `fromMe`): propio SOLO por el id que dio
 * el proveedor al enviar o por el texto COMPLETO de un envío reciente a ese chat. Lo demás lo
 * escribió una persona: queda en la Bandeja como mensaje del asesor y la IA se pausa.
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
    messageId: `E-${seq}-${Date.now()}`,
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

const isInbound = (n: string) => n === JOB_NAMES.inbound

async function receive(m: InboundMessage, maxRounds?: number) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll(isInbound, maxRounds)
}

async function reply() {
  await receive(msg())
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const assistantRows = () =>
  t.admin<{ id: string; wa: string | null; content: string; human: boolean }[]>`
    select m.id, m.whatsapp_message_id as wa, m.content, m.human_via_provider as human
    from public.messages m join public.conversations c on c.id = m.conversation_id
    where c.tenant_id = ${A.tenantId} and m.role = 'assistant' order by m.created_at, m.id`

const conv = async () => {
  const [c] = await t.admin<{ id: string; bot_paused: boolean; reason: string | null }[]>`
    select c.id, c.bot_paused, c.bot_paused_reason as reason from public.conversations c
    where c.tenant_id = ${A.tenantId} and c.lead_id is not null`
  return c
}

const echoSteps = async () =>
  (
    await t.admin<{ reason: string }[]>`
      select details->>'reason' as reason from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'received' and details->>'reason' in ('own_echo', 'echo_recheck')
      order by logged_at`
  ).map((r) => r.reason)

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
  await t.admin`delete from public.monitor_process_logs where tenant_id = ${A.tenantId}`
})

describe('Eco de una persona vs. eco propio', () => {
  it('«280 millones» escrito desde el celular (contenido en la respuesta del asistente) es de una persona: Bandeja + IA en pausa', async () => {
    await reply()
    await receive(msg({ fromMe: true, text: '280 millones', messageId: 'WA-HUMANO-CORTO' }))
    const rows = await assistantRows()
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ content: '280 millones', human: true, wa: 'WA-HUMANO-CORTO' })
    expect(await conv()).toMatchObject({ bot_paused: true, reason: 'agent_reply' })
  })

  it('eco con el id que devolvió el proveedor al enviar → propio (aunque el texto no coincida)', async () => {
    await reply()
    const [sent] = await assistantRows()
    expect(sent?.wa).toBeTruthy()
    await receive(msg({ fromMe: true, text: 'otro texto', messageId: sent?.wa ?? '' }))
    expect(await assistantRows()).toHaveLength(1)
    expect((await conv())?.bot_paused).toBe(false)
    expect(await echoSteps()).toEqual(['own_echo'])
  })

  it('eco sin id conocido pero con el texto COMPLETO (otros espacios y mayúsculas) → propio', async () => {
    await reply()
    await receive(
      msg({ fromMe: true, text: `  ${TEXT.toUpperCase().replace(/ /g, '  ')}`, messageId: 'WA-X' }),
    )
    expect(await assistantRows()).toHaveLength(1)
    expect((await conv())?.bot_paused).toBe(false)
  })

  it('adjunto sin texto cuyo id aún no está guardado (álbum en vuelo): se mira otra vez y por su id es propio', async () => {
    await reply()
    await receive(msg({ fromMe: true, type: 'image', text: '', messageId: 'WA-FOTO-1' }), 1)
    const again = t.queue.pending.filter((j) => isInbound(j.name))
    expect(again).toHaveLength(1)
    expect(again[0]?.data).toMatchObject({ echoRecheck: true, messageId: 'WA-FOTO-1' })
    expect(again[0]?.opts.startAfterSeconds).toBe(ECHO_RECHECK_SECONDS)
    // Mientras tanto se registra la foto con el id que devolvió el proveedor (recordBotAlbum).
    const [sent] = await assistantRows()
    await t.admin`
      insert into public.messages (tenant_id, conversation_id, role, content, whatsapp_message_id,
        delivery_status, media_type, kind, media)
      select ${A.tenantId}, conversation_id, 'assistant', '[Foto enviada]', 'WA-FOTO-1', 'sent',
        'image', 'image', ${JSON.stringify({ caption: '🏠 Apto 101' })}::jsonb
      from public.messages where id = ${sent?.id ?? ''}`
    await t.queue.runAll(isInbound)
    expect(await assistantRows()).toHaveLength(2)
    expect((await conv())?.bot_paused).toBe(false)
    expect(await echoSteps()).toEqual(['echo_recheck', 'own_echo'])

    // Pie de foto completo con otro id (proveedor sin id): también propio.
    await receive(msg({ fromMe: true, type: 'image', text: '🏠 Apto 101', messageId: 'WA-FOTO-X' }))
    expect(await assistantRows()).toHaveLength(2)
    expect((await conv())?.bot_paused).toBe(false)
  })

  it('adjunto sin texto que tampoco aparece al mirarlo otra vez: lo envió una persona', async () => {
    await reply()
    await receive(msg({ fromMe: true, type: 'image', text: '', messageId: 'WA-FOTO-PERSONA' }))
    const rows = await assistantRows()
    expect(rows.at(-1)).toMatchObject({ content: '[Adjunto enviado desde WhatsApp]', human: true })
    expect(await conv()).toMatchObject({ bot_paused: true, reason: 'agent_reply' })
    expect(await echoSteps()).toEqual(['echo_recheck'])
  })
})
