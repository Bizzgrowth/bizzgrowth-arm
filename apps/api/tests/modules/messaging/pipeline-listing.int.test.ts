import type { AssistantState } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunRequest } from '../../../src/integrations/ai/client'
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
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * falla de producción: ante «me interesa, ¿qué hay?» el asistente mandó 3 tarjetas en
 * mensajes separados y 30 fotos (álbum automático de cada inmueble) y en el turno siguiente
 * repitió las 3. Ahora:
 *  - la respuesta sale SIEMPRE en un solo mensaje de texto (un listado de varios 🏠 incluido);
 *  - un listado NUNCA lleva fotos (aunque la IA las pida) y el monitor lo registra; la ficha
 *    de UNA propiedad lleva el primer tramo de lo ELEGIDO, con el tope editable en el CRM;
 *  - el listado numerado (`shown_list`) se guarda y vuelve a la IA en el siguiente turno para
 *    resolver «el 3» sin repetir la lista.
 */

const CLIENT = '+573004441001'
const P = [
  '0b8a8a4e-0000-4000-8000-0000000000a1',
  '0b8a8a4e-0000-4000-8000-0000000000a2',
  '0b8a8a4e-0000-4000-8000-0000000000a3',
]
let t: TestApp
let A: { tenantId: string; channelId: string; client: Client }
let seq = 0
let reply: (req: AgentRunRequest) => Record<string, unknown> = () => ({})
const provider = fakeProvider('evolution')
const ai = fakeAi((req) => reply(req))
const clock = testClock()

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `LIST-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Listado',
    timestamp: new Date(),
  }
}

async function turn(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const photos = (id: string, n = 10) =>
  Array.from({ length: n }, (_, i) => `https://cdn.test/${id.slice(-2)}-${i}.jpg`)
const mediaSent = () => provider.sent.filter((s) => s.kind === 'media')

const LISTING =
  'Tengo estas opciones en venta:\n1. 🏠 Apto Mirador del Parque 406 — $431.290.000 · 73 m² · 3 hab · Chía\n2. 🏠 Apto Mirador del Parque 502 — $455.000.000 · 80 m² · 3 hab · Chía\n3. 🏠 Apto Mirador del Parque 601 — $470.000.000 · 85 m² · 3 hab · Chía\nMíralas todas aquí: https://app.test/p/horizonte?operationType=sale\n¿Cuál te llama la atención? Dime el número y te cuento más.'

/** lo que sale al cliente, con una línea en blanco entre la lista, el enlace y la pregunta. */
const LISTING_SENT = LISTING.replace('Chía\nMíralas', 'Chía\n\nMíralas').replace(
  'operationType=sale\n¿Cuál',
  'operationType=sale\n\n¿Cuál',
)

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  A = { ...a, channelId: await connectDefaultChannel(t, a.tenantId) }
  for (const [i, id] of P.entries()) {
    await t.admin`insert into public.properties (id, tenant_id, title, property_type, operation_type, price, city, state)
      values (${id}, ${A.tenantId}, ${`Apto Mirador del Parque ${i}`}, 'apartment', 'sale', 431290000, 'Chía', 'Cundinamarca')`
  }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  t.queue.clear()
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
})

describe('listado y ficha', () => {
  it('listado de 3: UN solo texto y cero archivos; la lista numerada vuelve en el siguiente turno', async () => {
    const at = new Date().toISOString()
    reply = () => ({
      reply_text: LISTING,
      media: [],
      context_update: {
        shown_property_ids: P,
        shown_properties: P.map((id, i) => ({ id, title: `Apto Mirador del Parque ${i}` })),
        media_sent: [],
        shown_list: {
          ids: P,
          at,
          total: 40,
          catalog_url: 'https://app.test/p/horizonte?operationType=sale',
        },
      },
    })
    await turn('me interesa, ¿qué hay?')
    expect(provider.texts()).toEqual([LISTING_SENT])
    expect(mediaSent()).toHaveLength(0)

    reply = () => ({ reply_text: 'El 3 es el Apto Mirador del Parque 601…', media: [] })
    await turn('el 3')
    expect(ai.runs.at(-1)?.context.shown_list).toEqual({
      ids: P,
      at,
      total: 40,
      catalog_url: 'https://app.test/p/horizonte?operationType=sale',
    })
  })

  it('aunque la IA pida fotos de las 3 del listado, no sale ninguna (y queda en el monitor)', async () => {
    reply = () => ({
      reply_text: LISTING,
      media: P.map((id) => ({ property_id: id, urls: photos(id), type: 'image' })),
    })
    await turn('¿qué tienen?')
    expect(provider.texts()).toEqual([LISTING_SENT])
    expect(mediaSent()).toHaveLength(0)
    const [log] = await t.admin<{ details: Record<string, unknown> }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'send_media' and status = 'skipped'
      order by logged_at desc limit 1`
    expect(log?.details).toMatchObject({ reason: 'listing' })
    expect([...((log?.details.property_ids ?? []) as string[])].sort()).toEqual([...P].sort())
  })

  it('ficha de UNA propiedad: un texto + como mucho `media_per_property` fotos (editable en el CRM)', async () => {
    const id = P[0] ?? ''
    await t.admin`update public.properties set images = ${photos(id ?? '')},
      assistant_media = ${photos(id ?? '')} where id = ${id}`
    reply = () => ({
      reply_text:
        '🏠 *Apto Mirador del Parque 406*\n💰 $431.290.000 · 73 m²\nFicha: https://app.test/p/horizonte/propiedades/x',
      media: [{ property_id: id, urls: photos(id ?? ''), type: 'image' }],
    })
    await turn('cuéntame del primero')
    expect(provider.texts()).toHaveLength(1)
    expect(mediaSent()).toHaveLength(3)

    // El admin sube el tope a 6 por propiedad y 8 por turno: aplica en el siguiente mensaje.
    const st = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    const saved = await A.client.patch<AssistantState>('/v1/assistant/draft/nodes/search', {
      expectedRevision: st.draftRevision,
      values: { media_per_property: 6, media_per_turn: 8 },
    })
    expect(saved.status).toBe(200)
    const pub = await A.client.post<AssistantState>('/v1/assistant/publish', {
      expectedRevision: saved.body.data.draftRevision,
      note: 'Más fotos por ficha',
    })
    expect(pub.status).toBe(200)
    provider.clear()
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await turn('cuéntame del primero')
    expect(mediaSent()).toHaveLength(6)
    await t.admin`update public.properties set images = '{}', assistant_media = '{}' where id = ${id}`
  })
})
