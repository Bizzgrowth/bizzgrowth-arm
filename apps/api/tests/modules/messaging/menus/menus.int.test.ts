import type { AssistantMenusState } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentQuickReplies, AgentRunResult } from '../../../../src/integrations/ai/client'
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
import { GENERIC_NOT_FOUND } from '../../../../src/middleware/error-handler'
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../../support/int-app'
import { addMember } from '../../users/team.test-helper'

/*
 * Mensajes con opciones por QR (Evolution) y su configuración por inmobiliaria:
 * guardar/leer aislado, límites, restaurar, permisos y auditoría; la IA pide un menú → sale el
 * menú NUMERADO con el formato de ESA inmobiliaria → el cliente responde «2», «2️⃣» o el texto →
 * vuelve como mensaje del cliente con la opción y su id; menús vencidos, dos menús abiertos y
 * números tras otra pregunta.
 */

const CLIENT = '+573004442204'
/** El antiabuso pausa tras 15 mensajes en 2 min (hora real): los últimos casos usan otro cliente. */
let client = CLIENT
const provider = fakeProvider('evolution')
let reply = 'Este es el apartamento 302.'
let quick: AgentQuickReplies | null = null
/** lo demás del resultado de la IA (p. ej. el listado mostrado). */
let extra: Partial<AgentRunResult> = {}
const ai = fakeAi(() => ({ reply_text: reply, quick_replies: quick, ...extra }))
const clock = testClock()
let t: TestApp
let admin: Client
let agent: Client
let A: { tenantId: string; channelId: string }
let B: { tenantId: string; client: Client }
let seq = 0

function msg(text: string, extra: Partial<InboundMessage> = {}): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: client,
    replyTo: client.slice(1),
    messageId: `T204-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Menú',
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

type Row = {
  id: string
  role: string
  content: string
  details: Record<string, unknown> | null
  whatsapp_message_id: string | null
}
const lastOf = async (role: 'user' | 'assistant') => {
  const [row] = await t.admin<Row[]>`
    select id, role, content, details, whatsapp_message_id from public.messages
    where tenant_id = ${A.tenantId} and role = ${role}
    order by created_at desc limit 1`
  return row
}
const lastRun = () => ai.runs[ai.runs.length - 1]

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  admin = a.client
  agent = (await addMember(t as unknown as IntApp, admin, 'agent')).client
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
  B = { tenantId: b.tenantId, client: b.client }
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
  extra = {}
})

describe('configuración por inmobiliaria', () => {
  it('sin guardar: valores por defecto (updatedAt null)', async () => {
    const r = await admin.get<AssistantMenusState>('/v1/assistant/menus')
    expect(r.status).toBe(200)
    expect(r.body.data.updatedAt).toBeNull()
    expect(r.body.data.config.menus.after_property.options.map((o) => o.title)).toEqual([
      'Agendar visita',
      'Ver más fotos',
      'Hablar con un asesor',
    ])
  })

  it('guarda, se lee igual, deja auditoría y otra inmobiliaria no lo ve', async () => {
    const put = await admin.put<AssistantMenusState>('/v1/assistant/menus', {
      menus: {
        after_property: {
          intro: '¿Qué hacemos?',
          options: [
            { action: 'schedule_visit', title: 'Agendar cita' },
            { action: 'more_photos', title: 'Ver más fotos' },
            { action: 'talk_to_advisor', title: 'Hablar con asesor' },
          ],
        },
      },
      qr: { closing: 'Responde con el número.' },
    })
    expect(put.status).toBe(200)
    expect(put.body.data.updatedAt).not.toBeNull()
    const get = await admin.get<AssistantMenusState>('/v1/assistant/menus')
    expect(get.body.data.config.menus.after_property.intro).toBe('¿Qué hacemos?')
    expect(get.body.data.config.qr.closing).toBe('Responde con el número.')
    const [audit] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'assistant.menus_updated'`
    expect(audit?.n).toBe(1)
    // Aislamiento: la otra inmobiliaria sigue con los valores por defecto.
    const other = await B.client.get<AssistantMenusState>('/v1/assistant/menus')
    expect(other.body.data.updatedAt).toBeNull()
    expect(other.body.data.config.menus.after_property.intro).toBe('¿Qué te gustaría hacer?')
    const [rows] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.message_formats where tenant_id = ${B.tenantId}`
    expect(rows?.n).toBe(0)
  })

  it('límites de Meta: un botón de más de 20 caracteres es 400 con el campo exacto', async () => {
    const r = await admin.put<unknown>('/v1/assistant/menus', {
      menus: {
        after_property: {
          options: [
            { action: 'schedule_visit', title: 'Agendar una visita ya mismo' },
            { action: 'more_photos', title: 'Fotos' },
          ],
        },
      },
    })
    expect(r.status).toBe(400)
    expect(JSON.stringify(r.body)).toContain('máximo 20 caracteres')
    expect(JSON.stringify(r.body)).toContain('after_property')
  })

  it('quien no configura el asistente no lo ve ni lo cambia (404 genérico)', async () => {
    for (const [m, u] of [
      ['GET', '/v1/assistant/menus'],
      ['PUT', '/v1/assistant/menus'],
    ] as const) {
      const r = await agent.call(m, u, m === 'PUT' ? { json: {} } : {})
      expect(r.status, `${m} ${u}`).toBe(404)
      expect(r.body).toMatchObject(GENERIC_NOT_FOUND)
    }
  })
})

describe('por QR: menú numerado y elección', () => {
  it('la IA pide un menú → sale numerado con los textos de ESTA inmobiliaria', async () => {
    quick = { menu: 'after_property' }
    await turn('hola, me interesa el 302')
    // La IA recibe los menús de la inmobiliaria.
    expect(lastRun()?.menus?.cases.after_property.options[0]).toEqual({
      action: 'schedule_visit',
      title: 'Agendar cita',
    })
    const texts = provider.texts()
    expect(texts).toHaveLength(1)
    expect(texts[0]).toBe(
      'Este es el apartamento 302.\n\n¿Qué hacemos?\n\n1️⃣ Agendar cita\n2️⃣ Ver más fotos\n3️⃣ Hablar con asesor\n\n_Responde con el número._',
    )
    // Nunca botones ni listas por QR.
    expect(provider.sent.some((s) => s.kind === 'options')).toBe(false)
    const row = await lastOf('assistant')
    expect(row?.content).toBe('Este es el apartamento 302.\n\n¿Qué hacemos?')
    expect(row?.details?.menu).toMatchObject({
      kind: 'numbered',
      source: 'after_property',
      options: [
        { id: 'menu:schedule_visit', title: 'Agendar cita' },
        { id: 'menu:more_photos', title: 'Ver más fotos' },
        { id: 'menu:talk_to_advisor', title: 'Hablar con asesor' },
      ],
    })
  })

  it('«2» → queda «2» con la opción «Ver más fotos» y su id; la IA recibe ambos', async () => {
    reply = 'Claro, aquí van.'
    await turn('2')
    const user = await lastOf('user')
    expect(user?.content).toBe('2')
    expect(user?.details?.choice).toMatchObject({
      optionId: 'menu:more_photos',
      title: 'Ver más fotos',
      via: 'number',
      raw: '2',
    })
    expect(lastRun()?.inbound.text).toBe(
      '2 (eligió: Ver más fotos) [opción del menú menu:more_photos]',
    )
    // El menú ofrecido queda en el historial que lee la IA, en una línea APARTE rotulada como nota
    // interna (pegado al texto, el modelo lo copiaba al cliente).
    const history =
      lastRun()
        ?.conversation.messages.map((m) => m.content)
        .join('\n') ?? ''
    expect(history).toMatch(
      /\n\[menú enviado con este mensaje \(nota interna[^\]]*\): Agendar cita · Ver más fotos/,
    )
    expect(history).not.toContain('[opciones que se le ofrecieron')
  })

  it('tras otra respuesta del asistente, «1» suelto ya no elige; el texto de la opción sí', async () => {
    await turn('1')
    expect((await lastOf('user'))?.details?.choice ?? null).toBeNull()
    expect((await lastOf('user'))?.content).toBe('1')
    await turn('hablar con asesor por favor')
    expect((await lastOf('user'))?.details?.choice).toMatchObject({
      optionId: 'menu:talk_to_advisor',
      via: 'text',
    })
  })

  it('una frase larga que menciona la opción sigue como texto normal', async () => {
    await turn('quiero ver más fotos de la cocina y saber cuánto vale la administración')
    expect((await lastOf('user'))?.details?.choice ?? null).toBeNull()
  })

  it('emoji numérico sobre el último menú', async () => {
    quick = { menu: 'after_property' }
    await turn('muéstrame el 302 otra vez')
    quick = null
    await turn('3️⃣')
    expect((await lastOf('user'))?.details?.choice).toMatchObject({
      optionId: 'menu:talk_to_advisor',
      via: 'emoji',
    })
  })

  it('dos menús abiertos: vale el CITADO; sin cita, el más reciente', async () => {
    quick = { menu: 'after_property' }
    await turn('el 302')
    const first = await lastOf('assistant')
    // Sin pregunta propia: el número suelto vale contra el menú más reciente.
    reply = 'Con gusto.'
    quick = { menu: 'closing' }
    await t.admin`update public.message_formats set config = jsonb_set(config, '{menus,closing,enabled}', 'true')
      where tenant_id = ${A.tenantId}`
    await turn('gracias')
    const second = await lastOf('assistant')
    expect(second?.details?.menu).toMatchObject({ source: 'closing' })
    quick = null
    // Citando el primero, «1» = la primera opción del PRIMER menú.
    await turn('1', { quotedId: first?.whatsapp_message_id ?? null })
    expect((await lastOf('user'))?.details?.choice).toMatchObject({
      optionId: 'menu:schedule_visit',
      menuMessageId: first?.id,
    })
    // Otra vez el segundo menú y sin cita: vale el más reciente (cierre: «Ver otras opciones»).
    quick = { menu: 'closing' }
    await turn('ok')
    quick = null
    await turn('1')
    expect((await lastOf('user'))?.details?.choice).toMatchObject({
      optionId: 'menu:other_properties',
    })
  })

  it('un menú vencido no interpreta la respuesta (vigencia configurable)', async () => {
    const cfg = (await admin.get<AssistantMenusState>('/v1/assistant/menus')).body.data.config
    expect((await admin.put('/v1/assistant/menus', { ...cfg, expires_minutes: 10 })).status).toBe(
      200,
    )
    quick = { menu: 'after_property' }
    await turn('el 302 por favor')
    quick = null
    clock.advance(11 * 60_000)
    await turn('2')
    const user = await lastOf('user')
    expect(user?.details?.choice ?? null).toBeNull()
    expect(user?.content).toBe('2')
    expect((await admin.put('/v1/assistant/menus', cfg)).status).toBe(200)
  })

  it('apagado («Usar menús de opciones»): la IA no recibe menús y sale solo texto', async () => {
    client = '+573004442205'
    const cfg = (await admin.get<AssistantMenusState>('/v1/assistant/menus')).body.data.config
    expect((await admin.put('/v1/assistant/menus', { ...cfg, enabled: false })).status).toBe(200)
    quick = { menu: 'after_property' }
    await turn('hola de nuevo')
    expect(lastRun()?.menus ?? null).toBeNull()
    expect(provider.texts()).toEqual(['Este es el apartamento 302.'])
    expect((await lastOf('assistant'))?.details ?? null).toBeNull()
    // Restaurar = guardar los valores por defecto.
    const restored = await admin.put<AssistantMenusState>('/v1/assistant/menus', {})
    expect(restored.body.data.config.enabled).toBe(true)
    expect(restored.body.data.config.menus.after_property.intro).toBe('¿Qué te gustaría hacer?')
  })

  it('una opción que la IA inventa (caso inexistente o inmueble no listado) se descarta', async () => {
    client = '+573004442206'
    quick = {
      menu: 'after_listing',
      options: [
        { id: 'menu:prop:11111111-2222-4333-8444-555555555555', title: 'Inventado' },
        { id: 'menu:prop:11111111-2222-4333-8444-666666666666', title: 'Otro' },
      ],
    }
    await turn('qué tienen')
    expect(provider.texts()).toEqual(['Este es el apartamento 302.'])
    quick = { menu: 'pagar_ya' }
    await turn('y ahora')
    expect(provider.texts()).toEqual(['Este es el apartamento 302.', 'Este es el apartamento 302.'])
  })

  it('auditoría 2: con una pregunta de datos pendiente, «3» es la respuesta; citando el menú, la opción', async () => {
    client = '+573004442207'
    reply = 'Este es el 302. ¿Cuántas habitaciones necesitas?'
    quick = { menu: 'after_property' }
    await turn('me interesa el 302')
    const menu = await lastOf('assistant')
    expect(menu?.details?.menu).toMatchObject({ pendingQuestion: true })
    reply = 'Perfecto, 3 habitaciones.'
    quick = null
    await turn('3')
    let user = await lastOf('user')
    expect(user?.content).toBe('3')
    expect(user?.details?.choice ?? null).toBeNull()
    expect(lastRun()?.inbound.text).toBe('3')
    // Citando el menú, el número sí elige (y la IA recibe lo escrito + lo interpretado).
    await turn('3', { quotedId: menu?.whatsapp_message_id ?? null })
    user = await lastOf('user')
    expect(user?.content).toBe('3')
    expect(user?.details?.choice).toMatchObject({ optionId: 'menu:talk_to_advisor', raw: '3' })
    expect(lastRun()?.inbound.text).toBe(
      '3 (eligió: Hablar con un asesor) [opción del menú menu:talk_to_advisor]',
    )
  })
})

describe('El menú complementa (campaña, P1/P9)', () => {
  const P1 = '11111111-2222-4333-8444-000000000216'
  const P2 = '11111111-2222-4333-8444-000000000217'
  const LISTADO = [
    'Tengo dos de 2 habitaciones:',
    '',
    '1. *Apartamento 101 Torre Arrayanes* — $315.000.000 · 58 m²',
    '2. *Apartamento 305 Reserva del Molino* — $342.000.000 · 61 m²',
    '',
    '¿Cuál te llama la atención? Dime el número 😊',
  ].join('\n')

  it('el texto ya trae el listado y su pregunta → sale UNA vez, sin repetirlo; «2» elige', async () => {
    client = '+573004442216'
    reply = LISTADO
    quick = {
      menu: 'after_listing',
      options: [
        { id: `menu:prop:${P1}`, title: 'Apartamento 101 Torre Arrayanes' },
        { id: `menu:prop:${P2}`, title: 'Apartamento 305 Reserva del Molino' },
      ],
    }
    extra = {
      context_update: {
        shown_property_ids: [P1, P2],
        shown_list: { ids: [P1, P2], at: new Date().toISOString() },
      },
    } as Partial<AgentRunResult>
    await turn('busco de 2 habitaciones')
    // Antes: el listado de la IA + «¿Cuál te interesa?» + el mismo listado numerado otra vez.
    expect(provider.texts()).toEqual([LISTADO])
    const menu = await lastOf('assistant')
    expect(menu?.details?.menu).toMatchObject({ kind: 'numbered', pendingQuestion: false })
    reply = 'Te cuento del 305.'
    quick = null
    extra = {}
    await turn('2')
    const user = await lastOf('user')
    expect(user?.details?.choice).toMatchObject({ optionId: `menu:prop:${P2}`, raw: '2' })
  })
})
