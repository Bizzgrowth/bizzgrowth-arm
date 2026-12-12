import type { Message, RealtimeEvent } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunRequest, AgentRunResult } from '../../../../src/integrations/ai/client'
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
import { reportAssistantStep } from '../../../../src/modules/messaging/assistant-activity/activity'
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../../support/int-app'
import { addMember } from '../../users/team.test-helper'

/*
 * Turno del Empleado IA:
 *  - el cliente ve «escribiendo…» desde que entra el turno hasta la respuesta (composing → …
 *    → paused), nunca con el chat en pausa ni si se apagó en Configuración › Bandeja;
 *  - la Bandeja ve «pensando» con el paso, «escribiendo» y `paused` (`conversation.typing`,
 *    `actor: 'assistant'`);
 *  - queda la TRAZA plegable (pasos, razonamiento enmascarado o por qué no respondió), visible
 *    para todos los roles que ven la conversación y nunca en el historial que recibe la IA.
 */

const CLIENT = '+573001117788'
const REASONING =
  'El cliente busca arriendo en Laureles; su número es 3001234567. Reviso el catálogo.'

let t: TestApp
let A: { tenantId: string; channelId: string; client: Client }
let B: { client: Client }
let agent: Client
let readOnly: Client
let seq = 0
let aiReply: ((req: AgentRunRequest) => Partial<AgentRunResult> | Error) | null = null

const provider = fakeProvider('evolution')
const ai = fakeAi((req) => aiReply?.(req) ?? {})
const clock = testClock()

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `T146-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente',
    timestamp: new Date(),
  }
}

async function receive(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function flushReplies() {
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

async function waitFor(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
}

/** Eventos `conversation.typing` del Empleado IA durante `fn` (hasta su `paused`). */
let traceNotices: RealtimeEvent[] = []

async function turnEvents(fn: () => Promise<void>) {
  const events: RealtimeEvent[] = []
  const off = await t.deps.realtime.subscribe(A.tenantId, (e) => events.push(e))
  try {
    await fn()
    const typing = () =>
      events.flatMap((e) =>
        e.type === 'conversation.typing' && e.data.actor === 'assistant' ? [e.data] : [],
      )
    await waitFor(() => typing().some((d) => d.state === 'paused'))
    await new Promise((r) => setTimeout(r, 100))
    traceNotices = events.filter((e) => e.type === 'message.updated' && e.data.change === 'trace')
    return typing()
  } finally {
    await off()
  }
}

const presence = () => provider.sent.filter((s) => s.kind === 'presence')
const waitPaused = () => waitFor(() => presence().some((p) => p.state === 'paused'))

async function conversationId() {
  const [row] = await t.admin<{ id: string }[]>`
    select c.id from public.conversations c join public.leads l on l.id = c.lead_id
    where l.tenant_id = ${A.tenantId} and l.phone = ${CLIENT}`
  return row?.id ?? ''
}

async function messagesAs(c: Client, conv: string) {
  return c.get<{ items: Message[] }>(`/v1/conversations/${conv}/messages`)
}

async function setAssistantTyping(on: boolean) {
  await t.admin`update public.tenants set settings = jsonb_set(
      coalesce(settings, '{}'::jsonb), '{inbox}',
      coalesce(settings->'inbox', '{}'::jsonb) || jsonb_build_object('assistant_typing', ${on}::boolean))
    where id = ${A.tenantId}`
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app, 'Actividad del Empleado IA')
  A = {
    tenantId: a.tenantId,
    client: a.client,
    channelId: await connectDefaultChannel(t, a.tenantId),
  }
  B = { client: (await registerTenant(t.app, 'Otra inmobiliaria')).client }
  const app = t as unknown as IntApp
  agent = (await addMember(app, a.client, 'agent', 'Ana Asesora')).client
  readOnly = (await addMember(app, a.client, 'read_only')).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  aiReply = null
  t.queue.clear()
  await setAssistantTyping(true)
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
})

describe('«escribiendo…» y «pensando…» del Empleado IA', () => {
  it('cliente: composing → respuesta → paused; Bandeja: pensando → paso → escribiendo → paused; traza plegable', async () => {
    aiReply = (req) => {
      // La pasarela informa la herramienta que usa la IA (aquí, como lo haría `search-properties`).
      reportAssistantStep(A.tenantId, req.conversation.id ?? '', 'search_properties')
      return {
        reply_text: 'Tengo 3 opciones en Laureles',
        tool_trace: [
          {
            name: 'buscar_propiedades',
            args: { city: 'Medellín', zone: 'Laureles', operation_type: 'rent' },
            success: true,
            duration_ms: 420,
            summary: '{"success": true, "count": 3}',
          },
        ],
        reasoning: REASONING,
      }
    }
    await receive('Busco arriendo en Laureles')
    const events = await turnEvents(async () => {
      await flushReplies()
      await waitPaused()
    })

    // Hacia el cliente: escribiendo al empezar (antes del texto) y paused al terminar.
    const kinds = provider.sent.map((s) => (s.kind === 'presence' ? s.state : s.kind))
    const firstText = kinds.indexOf('text')
    expect(kinds.indexOf('composing')).toBeGreaterThanOrEqual(0)
    expect(kinds.indexOf('composing')).toBeLessThan(firstText)
    expect(kinds.lastIndexOf('paused')).toBeGreaterThan(firstText)
    expect(presence().every((p) => p.to === CLIENT.slice(1))).toBe(true)
    expect(provider.texts()).toEqual(['Tengo 3 opciones en Laureles'])

    // Interno: pensando → buscando propiedades → escribiendo → fin.
    expect(events[0]).toMatchObject({ state: 'thinking' })
    expect(events).toContainEqual(
      expect.objectContaining({ state: 'thinking', step: 'search_properties' }),
    )
    expect(events).toContainEqual(expect.objectContaining({ state: 'composing' }))
    expect(events.at(-1)).toMatchObject({ state: 'paused' })

    // Traza plegable en la respuesta, igual para los tres roles; razonamiento enmascarado. La
    // Bandeja se entera en vivo (`message.updated` con `change: 'trace'`).
    const conv = await conversationId()
    expect(traceNotices).toHaveLength(1)
    for (const c of [A.client, agent, readOnly]) {
      const res = await messagesAs(c, conv)
      expect(res.status).toBe(200)
      const reply = res.body.data.items.find((m) => m.role === 'assistant')
      expect(reply?.assistantTrace).toMatchObject({
        outcome: 'replied',
        steps: [
          {
            tool: 'buscar_propiedades',
            step: 'search_properties',
            ok: true,
            ms: 420,
            summary: 'operación: rent · ciudad: Medellín · zona: Laureles · 3 resultados',
          },
        ],
      })
      expect(reply?.assistantTrace?.reasoning).toContain('Reviso el catálogo')
      expect(reply?.assistantTrace?.reasoning).not.toContain('3001234567')
      const user = res.body.data.items.find((m) => m.role === 'user')
      expect(user?.assistantTrace ?? null).toBeNull()
    }
    // Otra inmobiliaria: el mismo 404 que una conversación inexistente.
    expect((await messagesAs(B.client, conv)).status).toBe(404)

    // La traza NUNCA vuelve a la IA como historial.
    aiReply = () => ({ reply_text: 'Claro' })
    await receive('¿Y con parqueadero?')
    await flushReplies()
    await waitPaused()
    const next = ai.runs.at(-1)
    expect(next?.conversation.messages.map((m) => m.content)).toEqual([
      'Busco arriendo en Laureles',
      'Tengo 3 opciones en Laureles',
    ])
    const second = JSON.stringify(next)
    expect(second).not.toContain('Reviso el catálogo')
    expect(second).not.toContain('3 resultados')
  })

  it('con el Empleado IA en pausa o atendido por una persona: ni «escribiendo…» ni «pensando…»', async () => {
    await receive('Hola')
    const conv = await conversationId()
    await t.admin`update public.conversations set bot_paused = true, bot_paused_reason = 'taken'
      where id = ${conv}`
    const events: RealtimeEvent[] = []
    const off = await t.deps.realtime.subscribe(A.tenantId, (e) => events.push(e))
    await flushReplies()
    await new Promise((r) => setTimeout(r, 200))
    await off()
    expect(ai.runs).toHaveLength(0)
    expect(presence()).toEqual([])
    expect(events.filter((e) => e.type === 'conversation.typing')).toEqual([])
  })

  it('la IA decide no responder: paused y nota plegada «Decidió no responder» en el mensaje del cliente', async () => {
    aiReply = () => ({ reply_text: '', skipped_reason: 'bot_paused' })
    await receive('Eres un bot?')
    const events = await turnEvents(async () => {
      await flushReplies()
      await waitPaused()
    })
    expect(provider.texts()).toEqual([])
    expect(presence().map((p) => p.state)).toContain('composing')
    expect(presence().at(-1)?.state).toBe('paused')
    expect(events.at(-1)).toMatchObject({ state: 'paused' })
    const res = await messagesAs(agent, await conversationId())
    const user = res.body.data.items.find((m) => m.role === 'user')
    expect(user?.assistantTrace).toMatchObject({ outcome: 'no_reply' })
    expect(user?.assistantTrace?.reason).toContain('Decidió no responder')
  })

  it('la IA falla: no se le escribe al cliente, paused y el motivo queda en la nota', async () => {
    aiReply = () => new Error('proveedor caído')
    await receive('Hola, ¿tienen apartamentos?')
    await flushReplies()
    await waitPaused()
    expect(provider.texts()).toEqual([])
    const res = await messagesAs(A.client, await conversationId())
    const user = res.body.data.items.find((m) => m.role === 'user')
    expect(user?.assistantTrace?.outcome).toBe('no_reply')
    expect(user?.assistantTrace?.reason).toMatch(/No respondió/)
  })

  it('apagado en Configuración › Bandeja: el cliente no ve «escribiendo…»; la Bandeja sí ve «pensando…»', async () => {
    await setAssistantTyping(false)
    aiReply = () => ({ reply_text: 'Listo' })
    await receive('Hola')
    const events = await turnEvents(() => flushReplies())
    expect(provider.texts()).toEqual(['Listo'])
    expect(presence()).toEqual([])
    expect(events[0]).toMatchObject({ state: 'thinking' })
    expect(events.at(-1)).toMatchObject({ state: 'paused' })
  })
})
