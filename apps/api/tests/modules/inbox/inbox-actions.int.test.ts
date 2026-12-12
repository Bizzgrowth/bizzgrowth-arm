import { type InboxItem, inboxItemSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { deliverText } from '../../../src/modules/messaging/pipeline/delivery'
import { resolveChannel } from '../../../src/modules/whatsapp/channels'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { addMessage, seedConversation } from './inbox.test-helper'

/*
 * Bandeja: tomar/soltar (pausa/reanuda el asistente), respuesta humana dentro y fuera de
 * la ventana de 24 h (QR: una reapertura; Meta: plantilla), anti-spam y `messages.channel_id`
 * en los salientes.
 */

const provider = fakeProvider('evolution')
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let M: Awaited<ReturnType<typeof registerTenant>>
let agent: { client: Client; id: string }
let agent2: { client: Client; id: string }
let channelA = ''
let channelM = ''

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  A = await registerTenant(t.app, 'Bandeja Acciones QR')
  M = await registerTenant(t.app, 'Bandeja Acciones Meta')
  const app = t as unknown as IntApp
  agent = await addMember(app, A.client, 'agent', 'Andrés Asesor')
  agent2 = await addMember(app, A.client, 'agent', 'Beatriz Asesora')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
  channelM = await connectDefaultChannel(t, M.tenantId, 'meta')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

async function flush() {
  clock.set(new Date(Date.now() + 1000))
  await dispatchOutbox(t.deps)
}

const convRow = async (id: string) => {
  const [c] = await t.admin<
    {
      bot_paused: boolean
      bot_paused_reason: string | null
      taken_by: string | null
      reopen_sent_at: Date | null
    }[]
  >`select bot_paused, bot_paused_reason, taken_by, reopen_sent_at from public.conversations where id = ${id}`
  return c
}

const msgRow = async (id: string) => {
  const [m] = await t.admin<{ delivery_status: string; channel_id: string | null }[]>`
    select delivery_status, channel_id from public.messages where id = ${id}`
  return m
}

describe('tomar / soltar', () => {
  it('tomar pausa el asistente (motivo taken); otro asesor recibe 409; el admin puede forzar', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const taken = await agent.client.post<InboxItem>(`/v1/conversations/${convId}/take`, {})
    expect(taken.status).toBe(200)
    expect(inboxItemSchema.parse(taken.body.data)).toMatchObject({
      botPaused: true,
      botPausedReason: 'taken',
      takenBy: { id: agent.id, name: 'Andrés Asesor' },
    })
    expect(await convRow(convId)).toMatchObject({ bot_paused: true, taken_by: agent.id })
    const [ev] = await t.admin<{ payload: { reason: string } }[]>`
      select payload from public.outbox_events where tenant_id = ${A.tenantId}
        and type = 'lead.bot_paused' and payload->>'conversationId' = ${convId}`
    expect(ev?.payload.reason).toBe('taken')

    const other = await agent2.client.post(`/v1/conversations/${convId}/take`, { force: true })
    expect(other.status).toBe(409)
    expect(JSON.stringify(other.body)).toContain('Andrés Asesor')
    expect((await agent2.client.post(`/v1/conversations/${convId}/release`)).status).toBe(409)

    const forced = await A.client.post<InboxItem>(`/v1/conversations/${convId}/take`, {
      force: true,
    })
    expect(forced.status).toBe(200)
    expect(forced.body.data.takenBy?.id).toBe(A.userId)
  })

  it('soltar reanuda el asistente y deja la conversación sin dueño', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    await agent.client.post(`/v1/conversations/${convId}/take`, {})
    const res = await agent.client.post<InboxItem>(`/v1/conversations/${convId}/release`)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ botPaused: false, takenBy: null })
    expect(await convRow(convId)).toMatchObject({ bot_paused: false, taken_by: null })
  })

  it('una conversación cerrada no se toma', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { status: 'closed' })
    expect((await agent.client.post(`/v1/conversations/${convId}/take`, {})).status).toBe(409)
  })
})

describe('responder por QR (Evolution)', () => {
  it('dentro de 24 h: sale por la vía activa del número y marca channel_id', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA, inboundHoursAgo: 2 })
    const res = await agent.client.post<{ id: string }>(`/v1/conversations/${c.convId}/messages`, {
      content: 'Hola, te ayudo yo',
    })
    expect(res.status).toBe(201)
    provider.clear()
    await flush()
    expect(provider.sent).toContainEqual(
      expect.objectContaining({ kind: 'text', to: c.phone, text: 'Hola, te ayudo yo' }),
    )
    expect(await msgRow(res.body.data.id)).toEqual({
      delivery_status: 'sent',
      channel_id: channelA,
    })
  })

  it('fuera de 24 h: UN mensaje de reapertura y luego 409 hasta que el cliente responda', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA, inboundHoursAgo: 30 })
    const before = await agent.client.get<InboxItem>(`/v1/inbox/${c.convId}`)
    expect(before.body.data.window).toMatchObject({ state: 'closed', action: 'reopen_text' })
    const first = await agent.client.post(`/v1/conversations/${c.convId}/messages`, {
      content: '¿Seguimos con la visita?',
    })
    expect(first.status).toBe(201)
    expect((await convRow(c.convId))?.reopen_sent_at).not.toBeNull()
    const second = await agent.client.post<never>(`/v1/conversations/${c.convId}/messages`, {
      content: '¿Hola?',
    })
    expect(second.status).toBe(409)
    expect(second.body.error).toMatchObject({ code: 'WINDOW_CLOSED', details: { action: 'wait' } })
    const after = await agent.client.get<InboxItem>(`/v1/inbox/${c.convId}`)
    expect(after.body.data.window.action).toBe('wait')
    // El cliente responde: la ventana se abre y la reapertura se limpia.
    await addMessage(t, A.tenantId, c.convId, 'user', 'Sí, el sábado', { channelId: channelA })
    expect((await convRow(c.convId))?.reopen_sent_at).toBeNull()
    const third = await agent.client.post(`/v1/conversations/${c.convId}/messages`, {
      content: 'Perfecto',
    })
    expect(third.status).toBe(201)
  })

  it('a quien nunca escribió por QR no se le escribe primero (409 WINDOW_CLOSED)', async () => {
    const c = await seedConversation(t, A.tenantId, { inboundHoursAgo: null })
    const res = await agent.client.post<never>(`/v1/conversations/${c.convId}/messages`, {
      content: 'Hola',
    })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('WINDOW_CLOSED')
  })

  it('anti-spam: número en calentamiento y contacto excluido bloquean la reapertura', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA, inboundHoursAgo: 40 })
    await t.admin`update public.whatsapp_numbers set warmup_until = now() + interval '3 days'
      where tenant_id = ${A.tenantId} and is_default`
    const warm = await agent.client.post<never>(`/v1/conversations/${c.convId}/messages`, {
      content: 'Hola',
    })
    expect(warm.status).toBe(409)
    expect(warm.body.error).toMatchObject({
      code: 'PROACTIVE_LIMIT',
      details: { reason: 'warmup' },
    })
    await t.admin`update public.whatsapp_numbers set warmup_until = null
      where tenant_id = ${A.tenantId} and is_default`
    await t.admin`insert into public.excluded_contacts (tenant_id, phone, source)
      values (${A.tenantId}, ${c.phone}, 'opt_out')`
    const out = await agent.client.post<never>(`/v1/conversations/${c.convId}/messages`, {
      content: 'Hola',
    })
    expect(out.body.error).toMatchObject({
      code: 'PROACTIVE_LIMIT',
      details: { reason: 'opt_out' },
    })
    expect((await convRow(c.convId))?.reopen_sent_at).toBeNull()
  })

  it('respuestas del asistente (pipeline) también marcan channel_id', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    const channel = await resolveChannel(t.deps, A.tenantId, { channelId: channelA })
    if (!channel) throw new Error('sin canal')
    await deliverText(t.deps, channel, {
      tenantId: A.tenantId,
      leadId: c.leadId,
      conversationId: c.convId,
      phone: c.phone,
      to: c.phone,
      text: 'Respuesta del asistente',
    })
    const [m] = await t.admin<{ channel_id: string | null }[]>`
      select channel_id from public.messages where conversation_id = ${c.convId}
        and role = 'assistant' order by created_at desc limit 1`
    expect(m?.channel_id).toBe(channelA)
  })
})

describe('responder por Meta Cloud API', () => {
  it('fuera de 24 h: el texto se rechaza y se envía la plantilla una sola vez', async () => {
    const c = await seedConversation(t, M.tenantId, {
      name: 'Laura Gómez',
      channelId: channelM,
      inboundHoursAgo: 26,
    })
    const text = await M.client.post<never>(`/v1/conversations/${c.convId}/messages`, {
      content: 'Hola',
    })
    expect(text.status).toBe(409)
    expect(text.body.error).toMatchObject({
      code: 'WINDOW_CLOSED',
      details: { action: 'reopen_template' },
    })
    const tpl = await M.client.post<{ sent: true; message: { id: string; content: string } }>(
      `/v1/conversations/${c.convId}/template`,
    )
    expect(tpl.status).toBe(201)
    expect(tpl.body.data.message.content).toContain('Hola Laura')
    provider.clear()
    await flush()
    const sent = provider.sent.find((s) => s.kind === 'template' && s.to === c.phone)
    expect(sent?.template).toMatchObject({ name: 'retomar_conversacion' })
    expect(sent?.template?.params[0]).toBe('Laura')
    expect(await msgRow(tpl.body.data.message.id)).toEqual({
      delivery_status: 'sent',
      channel_id: channelM,
    })
    const again = await M.client.post<never>(`/v1/conversations/${c.convId}/template`)
    expect(again.status).toBe(409)
    expect(again.body.error.code).toBe('WINDOW_CLOSED')
  })

  it('dentro de 24 h la plantilla no aplica (409) y el texto sí sale', async () => {
    const c = await seedConversation(t, M.tenantId, { channelId: channelM, inboundHoursAgo: 1 })
    expect((await M.client.post(`/v1/conversations/${c.convId}/template`)).status).toBe(409)
    const ok = await M.client.post(`/v1/conversations/${c.convId}/messages`, { content: 'Hola' })
    expect(ok.status).toBe(201)
  })

  it('anti-spam: con 2 avisos enviados en 24 h la plantilla se bloquea', async () => {
    const c = await seedConversation(t, M.tenantId, { channelId: channelM, inboundHoursAgo: 30 })
    await t.admin`insert into public.notification_logs
      (tenant_id, channel, recipient_phone, recipient_type, status)
      values (${M.tenantId}, 'meta_whatsapp', ${c.phone}, 'client', 'sent'),
             (${M.tenantId}, 'meta_whatsapp', ${c.phone}, 'client', 'sent'),
             (${M.tenantId}, 'email', ${c.phone}, 'client', 'sent')`
    const res = await M.client.post<never>(`/v1/conversations/${c.convId}/template`)
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({ code: 'PROACTIVE_LIMIT', details: { reason: 'limit' } })
  })
})
