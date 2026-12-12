import type { OptionsMessage } from '@inmobiliaria/contracts'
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
import { type Client, cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * Mensajes con opciones por la API OFICIAL (Meta): la IA pide un menú → botones reales
 * (≤ 3) o lista (4–10) con el encabezado/pie/botón de la inmobiliaria → el cliente pulsa →
 * `button_reply`/`list_reply` (id) vuelve como mensaje del cliente con la opción. Cuerpo largo:
 * primero el texto y luego el menú con la introducción. Si Meta lo rechaza: menú numerado.
 */

const CLIENT = '+573004443204'
const provider = fakeProvider('meta')
let reply = 'Este es el apartamento 302.'
let quick: AgentQuickReplies | null = null
const ai = fakeAi(() => ({ reply_text: reply, quick_replies: quick }))
const clock = testClock()
let t: TestApp
let admin: Client
let A: { tenantId: string; channelId: string }
let seq = 0
let client = CLIENT

function msg(text: string, extra: Partial<InboundMessage> = {}): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'meta',
    from: client,
    replyTo: client.slice(1),
    messageId: `wamid.T204M-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Meta',
    timestamp: new Date(),
    ...extra,
  }
}

async function turn(text: string, extra: Partial<InboundMessage> = {}) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text, extra)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

type Row = { id: string; content: string; details: Record<string, unknown> | null; ext: string }
const lastOf = async (role: 'user' | 'assistant') => {
  const [row] = await t.admin<Row[]>`
    select id, content, details, whatsapp_message_id as ext from public.messages
    where tenant_id = ${A.tenantId} and role = ${role} order by created_at desc limit 1`
  return row
}
const sentOptions = () =>
  provider.sent.filter((s) => s.kind === 'options').map((s) => s.options as OptionsMessage)

const SLOTS = [
  '2026-12-09T09:00:00-05:00',
  '2026-12-09T10:00:00-05:00',
  '2026-12-09T15:00:00-05:00',
  '2026-12-10T09:00:00-05:00',
]

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  admin = a.client
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId, 'meta') }
  const put = await admin.put('/v1/assistant/menus', {
    official: {
      header: 'Bizzgrowth ARM',
      footer: 'Toca una opción',
      list_button: 'Ver horarios',
    },
  })
  expect(put.status).toBe(200)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  provider.clear()
  t.queue.clear()
  reply = 'Este es el apartamento 302.'
  quick = null
})

describe('API oficial: botones y lista', () => {
  it('después de un inmueble: 3 botones reales con encabezado y pie de la inmobiliaria', async () => {
    quick = { menu: 'after_property', omit: ['see_video'] }
    await turn('quiero ver el 302')
    expect(provider.texts()).toEqual([])
    const [m] = sentOptions()
    expect(m).toMatchObject({
      body: 'Este es el apartamento 302.\n\n¿Qué te gustaría hacer?',
      header: 'Bizzgrowth ARM',
      footer: 'Toca una opción',
      options: [
        { id: 'menu:schedule_visit', title: 'Agendar visita' },
        { id: 'menu:more_photos', title: 'Ver más fotos' },
        { id: 'menu:talk_to_advisor', title: 'Hablar con un asesor' },
      ],
    })
    expect((await lastOf('assistant'))?.details?.menu).toMatchObject({
      kind: 'buttons',
      header: 'Bizzgrowth ARM',
    })
  })

  it('el cliente pulsa un botón (button_reply) → elección con su id', async () => {
    const menu = await lastOf('assistant')
    reply = 'Perfecto, revisemos los horarios.'
    await turn('Agendar visita', {
      type: 'button',
      buttonPayload: 'menu:schedule_visit',
      quotedId: menu?.ext ?? null,
    })
    const user = await lastOf('user')
    expect(user?.content).toBe('Agendar visita')
    expect(user?.details?.choice).toMatchObject({
      optionId: 'menu:schedule_visit',
      via: 'button',
      menuMessageId: menu?.id,
    })
    expect(ai.runs[ai.runs.length - 1]?.inbound.text).toBe(
      'Agendar visita (eligió: Agendar visita) [opción del menú menu:schedule_visit]',
    )
  })

  it('horarios: 4 cupos = lista con el botón configurado', async () => {
    reply = 'Tengo estos cupos libres.'
    quick = {
      menu: 'offer_slots',
      options: SLOTS.map((s, i) => ({ id: `menu:slot:${s}`, title: `Cupo ${i + 1}` })),
    }
    // El caso trae 3 como máximo por defecto: se sube a 4 para probar la lista.
    const cfg = (await admin.get<{ config: Record<string, unknown> }>('/v1/assistant/menus')).body
      .data.config as { menus: Record<string, unknown> }
    await admin.put('/v1/assistant/menus', {
      ...cfg,
      menus: {
        ...cfg.menus,
        offer_slots: { enabled: true, intro: '¿Cuál te sirve?', max_options: 4 },
      },
    })
    await turn('qué horarios tienen')
    const [m] = sentOptions()
    expect(m?.options).toHaveLength(4)
    expect(m?.button).toBe('Ver horarios')
    expect((await lastOf('assistant'))?.details?.menu).toMatchObject({ kind: 'list' })
    // Elige una fila (list_reply).
    const menu = await lastOf('assistant')
    await turn('Cupo 2', {
      type: 'button',
      buttonPayload: `menu:slot:${SLOTS[1]}`,
      quotedId: menu?.ext,
    })
    expect((await lastOf('user'))?.details?.choice).toMatchObject({
      optionId: `menu:slot:${SLOTS[1]}`,
      via: 'button',
    })
  })

  it('cuerpo que no cabe en botones (> 1024): primero el texto, luego el menú con la introducción', async () => {
    client = '+573004443205'
    reply = 'Detalle. '.repeat(130).trim()
    quick = { menu: 'after_property' }
    await turn('cuéntame todo del 302')
    // El texto sale solo (la vía lo parte en párrafos), sin la introducción, y el menú después.
    expect(provider.texts()).toHaveLength(1)
    expect(provider.texts()[0]).toMatch(/^Detalle\./)
    expect(provider.texts()[0]).not.toContain('¿Qué te gustaría hacer?')
    expect(sentOptions()[0]?.body).toBe('¿Qué te gustaría hacer?')
  })

  it('Meta rechaza el interactivo: sale el menú numerado y queda el error en el monitor', async () => {
    client = '+573004443206'
    provider.state.failOptions = 1
    quick = { menu: 'after_property' }
    await turn('el 302')
    expect(sentOptions()).toHaveLength(0)
    expect(provider.texts()[0]).toContain('1️⃣ Agendar visita')
    const row = await lastOf('assistant')
    expect(row?.details?.menu).toMatchObject({ kind: 'numbered' })
    const [log] = await t.admin<{ details: Record<string, unknown> }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${A.tenantId} and step = 'send_whatsapp' and status = 'error'
      order by logged_at desc limit 1`
    expect(log?.details).toMatchObject({ reason: 'menu_rejected', code: 'upstream' })
    // El cliente responde con el número y se entiende igual.
    await turn('1')
    expect((await lastOf('user'))?.details?.choice).toMatchObject({
      optionId: 'menu:schedule_visit',
      via: 'number',
    })
  })
})
