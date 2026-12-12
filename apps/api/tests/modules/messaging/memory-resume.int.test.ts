import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
import { HISTORY_MAX_MESSAGES } from '../../../src/modules/messaging/memory'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * memoria a corto y largo plazo de punta a punta: una conversación larga que se retoma
 * DÍAS después (conversación nueva) le llega a la IA con el resumen acumulado, el perfil
 * (presupuesto, zonas, objeciones, propiedades ya vistas), el nombre del cliente y sus citas, así
 * no vuelve a preguntar lo que ya sabe. El formato de las preguntas lo cubren las evals de la IA.
 */

const CLIENT = '+573004442001'
const PROP = '0b8a8a4e-0000-4000-8000-0000000000c1'
let t: TestApp
let A: { tenantId: string; channelId: string }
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
    messageId: `MEM-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Carlos Ríos',
    timestamp: new Date(),
  }
}

async function turn(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
  const last = ai.runs.at(-1)
  if (!last) throw new Error('la IA no recibió el turno')
  return last
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
  await t.admin`insert into public.properties (id, tenant_id, title, property_type, operation_type, price, city, state, zone)
    values (${PROP}, ${A.tenantId}, 'Apto Mirador del Parque 406', 'apartment', 'sale', 431290000, 'Chía', 'Cundinamarca', 'Centro')`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('memoria retomada días después', () => {
  it('resumen + perfil + nombre + lo ya visto + citas llegan a la IA en la conversación nueva', async () => {
    reply = () => ({
      reply_text: 'Perfecto, Carlos: te muestro el Apto Mirador del Parque 406.',
      context_update: {
        shown_property_ids: [PROP],
        shown_properties: [{ id: PROP, title: 'Apto Mirador del Parque 406' }],
        media_sent: [],
      },
      memory_update: {
        profile: {
          budget_max: 450000000,
          operation: 'sale',
          zones: ['Chía'],
          objections: ['le parece lejos de Bogotá'],
          preferences: { financing: 'crédito hipotecario' },
          viewed_properties: [{ id: PROP, title: 'Apto Mirador del Parque 406' }],
        },
      },
    })
    const first = await turn('Hola, soy Carlos. Busco comprar en Chía, hasta 450 millones')
    // El nombre del perfil de WhatsApp nunca llega a la IA.
    expect(first.lead?.name ?? null).toBeNull()
    const lead = first.lead?.id ?? ''
    // El cliente da su nombre (actualizar_lead lo guarda con origen «client»).
    await t.admin`update public.leads set name = 'Carlos Ríos', name_source = 'client' where id = ${lead}`
    const [conv] = await t.admin<{ id: string }[]>`
      select id from public.conversations where lead_id = ${lead} order by created_at desc limit 1`
    // Conversación larga: más mensajes de los que caben en la ventana (se resumen al responder).
    for (let i = 0; i < HISTORY_MAX_MESSAGES + 10; i++) {
      await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
        values (${A.tenantId}, ${conv?.id ?? ''}, ${i % 2 ? 'assistant' : 'user'},
          ${`charla ${i} sobre acabados, parqueadero y administración`},
          now() - interval '5 hours' + make_interval(mins => ${i}))`
    }
    await t.admin`update public.messages set created_at = now() - interval '6 hours'
      where conversation_id = ${conv?.id ?? ''} and content like 'Hola, soy Carlos%'`
    await t.admin`insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
      values (${A.tenantId}, ${lead}, ${PROP}, now() + interval '6 days', 'scheduled')`
    await turn('¿y el parqueadero es propio?')
    expect(ai.summaries.length).toBeGreaterThan(0)
    expect(ai.summaries[0]?.messages[0]?.content).toContain('Busco comprar en Chía')

    // Días después: la conversación anterior se cerró; el cliente vuelve a escribir.
    await t.admin`update public.conversations set status = 'closed', ended_at = now() where lead_id = ${lead}`
    clock.advance(5 * 24 * 3_600_000)
    reply = () => ({ reply_text: '¡Hola de nuevo, Carlos! ¿Seguimos con el 406 en Chía?' })
    const back = await turn('hola, retomando')

    expect(back.lead?.name).toBe('Carlos Ríos')
    expect(back.memory?.summary).toContain('Busco comprar en Chía')
    expect(back.memory?.profile).toMatchObject({
      budget_max: 450000000,
      zones: ['Chía'],
      objections: ['le parece lejos de Bogotá'],
      preferences: { financing: 'crédito hipotecario' },
      viewed_properties: [{ id: PROP, title: 'Apto Mirador del Parque 406' }],
    })
    expect(back.appointments.map((a) => a.property_id)).toEqual([PROP])
    expect(back.memory?.messages_total).toBeGreaterThan(HISTORY_MAX_MESSAGES)
  })
})
