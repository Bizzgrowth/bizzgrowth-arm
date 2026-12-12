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
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * «que solo las envíe el agente si la persona muestra interés en alguna de las
 * propiedades… y así ya no enviará como antes todo ese álbum de 30 fotos».
 * La API impone la selección de quien publica (`properties.assistant_media`):
 *  - interés en UNA propiedad → solo las elegidas, en su orden, con el tope por respuesta
 *    (mín. de «fotos por propiedad» 3 y «archivos por respuesta» 5 por defecto) y un solo pie;
 *  - «¿más?» → las siguientes, sin repetir; al terminar, sin oferta de más;
 *  - sin elegidas → solo la portada con el enlace a la ficha;
 *  - un listado nuevo nunca lleva fotos; video → solo los videos elegidos;
 *  - otra inmobiliaria: nada de lo suyo sale aunque la IA dé su id.
 */

const CLIENT = '+573004442001'
const P = '0b8a8a4e-0000-4000-8000-0000000000b1'
const SIN = '0b8a8a4e-0000-4000-8000-0000000000b2'
const OTRA = '0b8a8a4e-0000-4000-8000-0000000000b3'
const PB = '0b8a8a4e-0000-4000-8000-0000000000b4'
let t: TestApp
let A: { tenantId: string; channelId: string }
let seq = 0
let reply: (req: AgentRunRequest) => Record<string, unknown> = () => ({})
const provider = fakeProvider('evolution')
const ai = fakeAi((req) => reply(req))
const clock = testClock()

const foto = (n: number) => `https://cdn.test/prop/${n}.jpg`
const VIDEO = 'https://cdn.test/prop/recorrido.mp4'
const ELEGIDAS = [9, 2, 5, 1, 7, 3, 10, 4, 6, 8].map(foto)

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `T121-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Fotos',
    timestamp: new Date(),
  }
}

async function turn(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const media = () => provider.sent.filter((s) => s.kind === 'media').map((s) => s.media)
const urls = () => media().map((m) => m?.url)
const captions = () => media().map((m) => m?.caption ?? null)
const ficha = (id: string, extra: Record<string, unknown> = {}) => ({
  reply_text: '🏠 *Apto Mirador del Parque 302*\n💰 $431.290.000',
  // La IA pide fotos (con cualquier URL): la API decide cuáles salen.
  media: [{ property_id: id, urls: ['https://cdn.test/no-elegida.jpg'], type: 'image' }],
  ...extra,
})

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
  const all = Array.from({ length: 12 }, (_, i) => foto(i + 1))
  await t.admin`insert into public.properties (id, tenant_id, title, property_type, operation_type, price, city, state, images, videos, assistant_media)
    values
      (${P}, ${A.tenantId}, 'Apto Mirador del Parque 302', 'apartment', 'sale', 431290000, 'Chía', 'Cundinamarca', ${all}, ${[VIDEO]}, ${ELEGIDAS}),
      (${SIN}, ${A.tenantId}, 'Apto Mirador del Parque 505', 'apartment', 'sale', 455000000, 'Chía', 'Cundinamarca', ${[foto(20), foto(21)]}, '{}', '{}'),
      (${OTRA}, ${A.tenantId}, 'Apto Mirador del Parque 510', 'apartment', 'sale', 470000000, 'Chía', 'Cundinamarca', ${[foto(30)]}, '{}', ${[foto(30)]})`
  await t.admin`insert into public.properties (id, tenant_id, title, property_type, operation_type, price, city, state, images, assistant_media)
    values (${PB}, ${b.tenantId}, 'Casa de otra inmobiliaria', 'house', 'sale', 1, 'Cali', 'Valle', ${[foto(40)]}, ${[foto(40)]})`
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

describe('fotos elegidas por quien publica', () => {
  it('interés en UNA: solo las elegidas, en su orden, hasta el tope, como álbum con un pie', async () => {
    reply = () => ficha(P)
    await turn('me interesa el 302, ¿tienes fotos?')
    expect(urls()).toEqual(ELEGIDAS.slice(0, 3))
    expect(urls()).not.toContain('https://cdn.test/no-elegida.jpg')
    expect(captions()).toEqual([
      '📷 Apto Mirador del Parque 302 · 1–3 de 10\n¿Te mando más? Escríbeme «más fotos» 😊',
      null,
      null,
    ])
    expect(provider.texts()).toEqual(['🏠 *Apto Mirador del Parque 302*\n💰 $431.290.000'])
  })

  it('«¿más?» manda las siguientes sin repetir, hasta terminar (sin oferta al final)', async () => {
    reply = () => ficha(P)
    await turn('fotos del 302')
    const seen = [...urls()]
    for (const expected of [ELEGIDAS.slice(3, 6), ELEGIDAS.slice(6, 9), ELEGIDAS.slice(9)]) {
      provider.clear()
      reply = () => ({ reply_text: '¡Claro! Aquí van más 👇', media: ficha(P).media })
      await turn('más fotos')
      expect(urls()).toEqual(expected)
      for (const u of urls()) expect(seen).not.toContain(u)
      seen.push(...urls().filter((u): u is string => typeof u === 'string'))
    }
    expect(captions()[0]).toBe('📷 Apto Mirador del Parque 302 · 10 de 10')
    expect(new Set(seen)).toEqual(new Set(ELEGIDAS))
    // Ya no quedan: no sale nada (la IA comparte el enlace de la ficha).
    provider.clear()
    await turn('más')
    expect(urls()).toEqual([])
    const sent = ai.runs.at(-1)?.context.media_sent ?? []
    expect(sent.filter((k) => k.startsWith(`${P}:i:`))).toHaveLength(10)
  })

  it('sin elegidas: solo la portada, con el enlace a la ficha en el pie', async () => {
    reply = () => ficha(SIN)
    await turn('y el 505?')
    expect(urls()).toEqual([foto(20)])
    expect(captions()[0]).toMatch(
      new RegExp(
        `^📷 Apto Mirador del Parque 505\\nMás fotos en la ficha: .+/p/[^/]+/propiedades/${SIN}$`,
      ),
    )
  })

  it('un listado nuevo (2+ numerados) no lleva fotos aunque la IA pida de una sola', async () => {
    reply = () => ({
      ...ficha(P),
      reply_text: '1. Apto 302\n2. Apto 505\n¿Cuál te gusta?',
      context_update: {
        shown_property_ids: [P, SIN],
        shown_properties: [],
        media_sent: [],
        shown_list: { ids: [P, SIN], at: new Date().toISOString(), total: 2, catalog_url: null },
      },
    })
    await turn('¿qué tienes en Chía?')
    expect(urls()).toEqual([])
    const [log] = await t.admin<{ details: Record<string, unknown> }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'send_media' and status = 'skipped'
      order by logged_at desc limit 1`
    expect(log?.details).toMatchObject({ reason: 'listing', property_ids: [P] })
  })

  it('video: solo los videos elegidos (sin elegir, ninguno)', async () => {
    await t.admin`update public.properties set assistant_media = ${[...ELEGIDAS, VIDEO]} where id = ${P}`
    reply = () => ({
      reply_text: 'Te mando el recorrido 🎬',
      media: [{ property_id: P, urls: ['https://cdn.test/otro.mp4'], type: 'video' }],
    })
    await turn('¿tienes video del 302?')
    expect(media().map((m) => [m?.url, m?.type])).toEqual([[VIDEO, 'video']])

    provider.clear()
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    await t.admin`update public.properties set assistant_media = ${ELEGIDAS} where id = ${P}`
    await turn('¿tienes video del 302?')
    expect(urls()).toEqual([])
  })

  it('Ficha que ya pregunta + fotos → sin el menú «¿Qué te gustaría hacer?» después', async () => {
    const quick_replies = { menu: 'after_property' }
    reply = () =>
      ficha(P, {
        reply_text:
          '🏠 *Apto Mirador del Parque 302*\n💰 $431.290.000\n\n¿Qué día te gustaría verlo?',
        quick_replies,
      })
    await turn('me interesa el 302')
    expect(urls()).toHaveLength(3)
    expect(provider.texts()).toEqual([
      '🏠 *Apto Mirador del Parque 302*\n💰 $431.290.000\n\n¿Qué día te gustaría verlo?',
    ])

    // Sin pregunta propia, el menú sí sale después de las fotos.
    provider.clear()
    await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
    reply = () => ficha(P, { quick_replies })
    await turn('me interesa el 302')
    const texts = provider.texts()
    expect(texts).toHaveLength(2)
    expect(texts[1]).toContain('Agendar visita')
  })

  it('nunca sale multimedia de otra inmobiliaria aunque la IA dé su id', async () => {
    reply = () => ficha(PB)
    await turn('mándame fotos de esa casa')
    expect(urls()).toEqual([])
  })

  it('una foto que se quita de la propiedad deja de salir', async () => {
    await t.admin`update public.properties set images = ${[foto(31)]} where id = ${OTRA}`
    reply = () => ficha(OTRA)
    await turn('fotos del 510')
    // La elegida (30) ya no es de la propiedad: queda sin selección → portada nueva (31).
    expect(urls()).toEqual([foto(31)])
  })
})
