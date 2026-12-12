import type { AiReplyResult } from '@inmobiliaria/contracts'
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
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'
import { addMember } from '../users/team.test-helper'

/*
 * (c) — «Responder con IA» tras una falla del proveedor de IA (incidente real: clave de
 * DeepSeek vencida). El turno vuelve a correr por el mismo camino del pipeline, con permiso de
 * escritura, auditoría, protección contra doble respuesta y error claro si vuelve a fallar.
 */

const CLIENT = '+573007778899'
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let readOnly: Client
let channelId = ''
let aiDown = true
let seq = 0

const provider = fakeProvider('evolution')
const ai = fakeAi(() =>
  aiDown
    ? new Error('401 Unauthorized: invalid api key')
    : {
        reply_text: 'Ya te cuento los detalles.',
        usage: { tokens_in: 10, tokens_out: 5, model: 'f' },
      },
)
const clock = testClock()

function inbound(over: Partial<InboundMessage> = {}): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `M-${seq}-${Date.now()}`,
    type: 'text',
    text: '¿Sigue disponible el apartamento?',
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: null,
    timestamp: new Date(),
    ...over,
  }
}

async function customerWrites() {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(inbound()) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const convId = async () => {
  const [row] = await t.admin<{ id: string }[]>`
    select c.id from public.conversations c where c.tenant_id = ${A.tenantId}
    order by c.created_at desc limit 1`
  return row?.id ?? ''
}

const url = (id: string) => `/v1/conversations/${id}/ai-reply`

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app, 'Responder con IA')
  channelId = await connectDefaultChannel(t, A.tenantId)
  const app = t as unknown as IntApp
  agent = (await addMember(app, A.client, 'agent', 'Ana Asesora')).client
  readOnly = (await addMember(app, A.client, 'read_only', 'Rita Lectura')).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  t.queue.clear()
  aiDown = true
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
})

describe('(c): POST /v1/conversations/:id/ai-reply', () => {
  it('tras la falla del proveedor: responde, audita y un segundo clic no vuelve a contestar', async () => {
    await customerWrites()
    expect(provider.texts()).toEqual([])
    const id = await convId()
    aiDown = false
    const [first, second] = await Promise.all([
      agent.post<AiReplyResult>(url(id)),
      agent.post(url(id)),
    ])
    const ok = [first, second].filter((r) => r.status === 200)
    expect(ok).toHaveLength(1)
    expect(ok[0]?.body.data).toMatchObject({ status: 'replied' })
    expect([first, second].find((r) => r.status !== 200)?.status).toBe(409)
    expect(provider.texts()).toEqual(['Ya te cuento los detalles.'])
    const [audit] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where entity_id = ${id} and action = 'conversation.ai_reply'`
    expect(audit?.n).toBe(1)
    // Ya contestada: nada pendiente.
    const again = await agent.post<unknown>(url(id))
    expect(again.status).toBe(409)
    expect(JSON.stringify(again.body)).toContain('nada pendiente')
  })

  it('si la IA vuelve a fallar: error explícito «La IA no respondió: …» y el botón sigue disponible', async () => {
    await customerWrites()
    const id = await convId()
    const res = await agent.post<unknown>(url(id))
    expect(res.status).toBe(502)
    expect(JSON.stringify(res.body)).toContain('La IA no respondió:')
    expect(provider.texts()).toEqual([])
    aiDown = false
    expect((await agent.post<AiReplyResult>(url(id))).status).toBe(200)
  })

  it('permisos: solo lectura 403; chat de otra inmobiliaria 404; con la IA en pausa, 409 claro', async () => {
    await customerWrites()
    const id = await convId()
    expect((await readOnly.post(url(id))).status).toBe(403)
    const other = await registerTenant(t.app, 'Otra inmobiliaria')
    expect((await other.client.post(url(id))).status).toBe(404)
    await t.admin`update public.conversations set bot_paused = true, bot_paused_reason = 'manual' where id = ${id}`
    const paused = await agent.post<unknown>(url(id))
    expect(paused.status).toBe(409)
    expect(JSON.stringify(paused.body)).toContain('pausa')
  })

  it('sin pendientes del cliente (el último es nuestro): 409', async () => {
    const { convId: cid } = await seedConversation(t, A.tenantId, { channelId })
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content)
      values (${A.tenantId}, ${cid}, 'assistant', 'Hola, ¿en qué te ayudo?')`
    expect((await agent.post(url(cid))).status).toBe(409)
  })
})
