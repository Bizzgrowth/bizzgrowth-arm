import type { MessagePage } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { VoiceSummaryRequest } from '../../../../src/integrations/ai/assist'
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
import { clearMediaCache } from '../../../../src/modules/messaging/pipeline/media-understanding'
import { type Client, cleanupTestData, registerTenant } from '../../../support/int-app'
import { oggOf } from '../../../support/ogg'

/*
 * Nota de voz LARGA de un CLIENTE: con «Bandeja: resumir las de los clientes» encendido
 * (apagado por defecto: gasta), el equipo ve el resumen y los pendientes junto a la transcripción
 * (`media.aiSummary`, solo equipo). Apagado o corta: nada extra. IA simulada.
 */

const provider = fakeProvider('evolution')
const clock = testClock()
const ai = fakeAi(undefined, undefined, () => 'Quiero ver el 204 el sábado y que me manden fotos')
const summaries: VoiceSummaryRequest[] = []
let t: TestApp
let A: { tenantId: string; channelId: string; client: Client }
let seq = 0
let CLIENT = '+573006660000'

function audio(): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `VS-${seq}-${Date.now()}`,
    type: 'audio',
    text: '',
    mediaRef: { id: `a-${seq}`, mimeType: 'audio/ogg; codecs=opus', voice: true },
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente',
    timestamp: new Date(),
  }
}

async function receive(seconds: number) {
  provider.provider.downloadMedia = async () => ({ data: oggOf(seconds), mimeType: 'audio/ogg' })
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(audio()) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function lastVoice() {
  const [conv] = await t.admin<{ id: string }[]>`
    select c.id from public.conversations c join public.leads l on l.id = c.lead_id
    where l.tenant_id = ${A.tenantId} and l.phone = ${CLIENT}`
  const res = await A.client.get<MessagePage>(`/v1/conversations/${conv?.id}/messages?limit=10`)
  return res.body.data.items.at(-1)
}

const setInbox = async (inbox: Record<string, unknown>) => {
  const res = await A.client.patch('/v1/tenant', { settings: { inbox } })
  expect(res.status).toBe(200)
}

beforeAll(async () => {
  ai.ai.assist = {
    async summarizeVoice(req) {
      summaries.push(req)
      return {
        lines: ['Quiere ver el 204 el sábado'],
        todos: ['Enviarle fotos del 204'],
        fallback: false,
        usage: { tokens_in: 50, tokens_out: 20, model: 'deepseek-flash', provider: 'deepseek' },
      }
    },
    async suggestReply() {
      return { text: null, gaps: [], fallback: true }
    },
  }
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  A = { ...a, channelId: await connectDefaultChannel(t, a.tenantId) }
})

beforeEach(() => {
  CLIENT = `+5730066600${String(seq).padStart(2, '0')}`
  clearMediaCache()
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('resumen de notas de voz largas de clientes ', () => {
  it('apagado por defecto: solo la transcripción, sin llamada extra', async () => {
    await receive(120)
    const m = await lastVoice()
    expect(m?.media?.transcript).toContain('204')
    expect(m?.media?.aiSummary ?? null).toBeNull()
    expect(summaries).toHaveLength(0)
  })

  it('encendido: la larga trae su resumen con pendientes (solo equipo) y el consumo queda en `media`', async () => {
    await setInbox({ voice_summary_clients: true })
    await receive(120)
    const m = await lastVoice()
    expect(m?.media?.aiSummary).toBe(
      '• Quiere ver el 204 el sábado\n\nPendientes:\n• Enviarle fotos del 204',
    )
    expect(summaries.at(-1)).toMatchObject({ speaker: 'client', seconds: 120 })
    const [usage] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.ai_usage_turns
      where tenant_id = ${A.tenantId} and source = 'media' and model = 'deepseek-flash'`
    expect(usage?.n).toBe(1)
  })

  it('encendido pero corta: sin resumen', async () => {
    const n = summaries.length
    await receive(20)
    const m = await lastVoice()
    expect(m?.media?.aiSummary ?? null).toBeNull()
    expect(summaries.length).toBe(n)
  })

  it('con «mostrar transcripciones» apagado, el resumen tampoco se ve', async () => {
    await setInbox({ show_transcripts: false })
    await receive(120)
    const m = await lastVoice()
    expect(m?.media?.aiSummary ?? null).toBeNull()
    await setInbox({ show_transcripts: true, voice_summary_clients: false })
  })
})
