import {
  type InboxItem,
  inboxItemSchema,
  type NewChatCheck,
  type NewChatResult,
  newChatCheckResultSchema,
  newChatResultSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { rollbackUndeliverable } from '../../../src/modules/inbox/new-chat-rollback'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { phone } from './inbox.test-helper'

/*
 * Chat NUEVO desde la bandeja: un número sin WhatsApp no deja NADA; uno válido crea al
 * enviar el CONTACTO (aún no es lead; origen `advisor`, asignado a quien lo inicia,
 * autorización como lead manual) y
 * la conversación con el asistente apagado, sin duplicar; por la API de Meta solo la plantilla
 * (y un 131026 —en la respuesta o en el webhook— no deja registro); encender el asistente y que el
 * cliente responda entra al pipeline normal; topes del anti-spam editables; permisos.
 */

const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let M: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let reader: { client: Client; id: string }
let channelA = ''
let channelM = ''

const AUTH = { dataAuthorization: true }

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app, 'Chat nuevo QR')
  M = await registerTenant(t.app, 'Chat nuevo Meta')
  B = await registerTenant(t.app, 'Chat nuevo ajena')
  reader = await addMember(t as unknown as IntApp, A.client, 'read_only', 'Lucía Lectura')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
  channelM = await connectDefaultChannel(t, M.tenantId, 'meta')
  await t.admin`update public.whatsapp_numbers set warmup_until = null
    where tenant_id in (${A.tenantId}, ${M.tenantId})`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const leadsWith = async (tenantId: string, p: string) =>
  t.admin<
    {
      id: string
      source: string
      assigned_to: string | null
      name: string | null
      lead_since: Date | null
    }[]
  >`select id, source, assigned_to, name, lead_since from public.leads
    where tenant_id = ${tenantId} and phone = ${p}`

const convOf = async (id: string) => {
  const [c] = await t.admin<
    {
      bot_paused: boolean
      bot_paused_reason: string | null
      opened_by: string | null
      taken_by: string | null
      reopen_sent_at: Date | null
    }[]
  >`select bot_paused, bot_paused_reason, opened_by, taken_by, reopen_sent_at
    from public.conversations where id = ${id}`
  return c
}

const check = (c: Client, p: string) =>
  c.post<NewChatCheck>('/v1/inbox/new-chat/check', { phone: p })

describe('WhatsApp por QR (Evolution)', () => {
  it('un número sin WhatsApp: la comprobación lo dice y enviar NO crea lead ni conversación', async () => {
    const p = phone()
    provider.state.noWhatsapp.add(p.slice(1))
    const res = await check(A.client, p)
    expect(res.status).toBe(200)
    expect(newChatCheckResultSchema.parse(res.body.data)).toMatchObject({
      status: 'no_whatsapp',
      verified: false,
      requiresTemplate: false,
    })
    const sent = await A.client.post('/v1/inbox/new-chat', { phone: p, text: 'Hola', ...AUTH })
    expect(sent.status).toBe(409)
    expect(sent.body).toMatchObject({ success: false, error: { code: 'NO_WHATSAPP' } })
    expect(await leadsWith(A.tenantId, p)).toHaveLength(0)
  })

  it('normaliza el número (CO por defecto) y exige la declaración de autorización', async () => {
    const res = await check(A.client, '312 555 0199')
    expect(res.body.data.phone).toBe('+573125550199')
    const noAuth = await A.client.post('/v1/inbox/new-chat', { phone: '3125550199', text: 'Hola' })
    expect(noAuth.status).toBe(400)
    expect(await leadsWith(A.tenantId, '+573125550199')).toHaveLength(0)
  })

  it('número válido: al enviar crea CONTACTO (advisor, asignado) y chat con el asistente apagado; sin duplicar', async () => {
    const p = phone()
    const ok = await check(A.client, p)
    expect(ok.body.data).toMatchObject({ status: 'ready', verified: true, existing: null })
    expect(await leadsWith(A.tenantId, p)).toHaveLength(0)

    const res = await A.client.post<NewChatResult>('/v1/inbox/new-chat', {
      phone: p,
      text: 'Hola Laura, te escribe tu asesor',
      name: 'Laura Nueva',
      ...AUTH,
    })
    expect(res.status).toBe(201)
    const out = newChatResultSchema.parse(res.body.data)
    expect(out.contactCreated).toBe(true)
    expect(out.item.lead.isContact).toBe(true)
    expect(out.item).toMatchObject({ botPaused: true, startedByAdvisor: true })
    expect(out.item.window.action).toBe('reply')
    const leads = await leadsWith(A.tenantId, p)
    expect(leads).toHaveLength(1)
    expect(leads[0]).toMatchObject({
      source: 'advisor',
      assigned_to: A.userId,
      name: 'Laura Nueva',
      lead_since: null,
    })
    expect(await convOf(out.conversationId)).toMatchObject({
      bot_paused: true,
      bot_paused_reason: 'human_started',
      opened_by: A.userId,
      taken_by: A.userId,
    })
    const consents = await t.admin<{ purpose: string; declared_by: string }[]>`
      select purpose, declared_by from public.consent_records where subject_id = ${out.leadId}`
    expect(consents).toEqual([{ purpose: 'manual_entry', declared_by: A.userId }])

    clock.set(new Date(Date.now() + 1000))
    await dispatchOutbox(t.deps)
    expect(provider.sent).toContainEqual(
      expect.objectContaining({ kind: 'text', to: p, text: 'Hola Laura, te escribe tu asesor' }),
    )
    const [m] = await t.admin<{ channel_id: string | null; sender_user_id: string }[]>`
      select channel_id, sender_user_id from public.messages where conversation_id = ${out.conversationId}`
    expect(m).toEqual({ channel_id: channelA, sender_user_id: A.userId })

    // Mismo número otra vez: abre ESE chat (no duplica).
    const again = await check(A.client, p)
    expect(again.body.data).toMatchObject({
      status: 'existing',
      existing: { leadId: out.leadId, conversationId: out.conversationId },
    })
    const dup = await A.client.post('/v1/inbox/new-chat', { phone: p, text: 'Otra vez', ...AUTH })
    expect(dup.status).toBe(409)
    expect(dup.body).toMatchObject({ error: { code: 'CONFLICT' } })
    expect(await leadsWith(A.tenantId, p)).toHaveLength(1)
  })

  it('tope sin respuesta del cliente (editable): el 3.er mensaje se frena', async () => {
    const p = phone()
    const res = await A.client.post<NewChatResult>('/v1/inbox/new-chat', {
      phone: p,
      text: 'Primero',
      ...AUTH,
    })
    const id = res.body.data.conversationId
    const second = await A.client.post(`/v1/conversations/${id}/messages`, { content: 'Segundo' })
    expect(second.status).toBe(201)
    const third = await A.client.post(`/v1/conversations/${id}/messages`, { content: 'Tercero' })
    expect(third.status).toBe(409)
    expect(third.body).toMatchObject({
      error: { code: 'PROACTIVE_LIMIT', details: { reason: 'unanswered' } },
    })
    const raised = await A.client.patch('/v1/inbox/settings', { unansweredMax: 3 })
    expect(raised.status).toBe(200)
    const now = await A.client.post(`/v1/conversations/${id}/messages`, { content: 'Tercero' })
    expect(now.status).toBe(201)
  })

  it('tope de chats nuevos por línea y día (editable)', async () => {
    await A.client.patch('/v1/inbox/settings', { newChatsPerDay: 1 })
    const [{ n } = { n: 0 }] = await t.admin<{ n: number }[]>`
      select count(*)::int n from public.conversations where tenant_id = ${A.tenantId} and opened_by is not null`
    expect(n).toBeGreaterThanOrEqual(1)
    const res = await A.client.post('/v1/inbox/new-chat', { phone: phone(), text: 'Hola', ...AUTH })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: { details: { reason: 'daily_new_chats' } } })
    await A.client.patch('/v1/inbox/settings', { newChatsPerDay: 20 })
  })

  it('encender el asistente y que el cliente responda: entra al pipeline normal (sin duplicar el lead)', async () => {
    const p = phone()
    const res = await A.client.post<NewChatResult>('/v1/inbox/new-chat', {
      phone: p,
      text: 'Hola, ¿sigues buscando apartamento?',
      ...AUTH,
    })
    const id = res.body.data.conversationId
    const on = await A.client.post<InboxItem>(`/v1/conversations/${id}/release`)
    expect(on.status).toBe(200)
    expect(inboxItemSchema.parse(on.body.data)).toMatchObject({ botPaused: false, takenBy: null })
    const runs = ai.runs.length
    const job = serializeInbound({
      tenantId: A.tenantId,
      channelId: channelA,
      provider: 'evolution',
      from: p,
      replyTo: p.slice(1),
      messageId: `NC-${Date.now()}`,
      type: 'text',
      text: 'Sí, en Chía',
      mediaRef: null,
      fromMe: false,
      isGroup: false,
      buttonPayload: null,
      senderName: 'Cliente Responde',
      timestamp: new Date(),
    })
    await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...job })
    await t.queue.runAll((name) => name === JOB_NAMES.inbound)
    clock.advance(60_000)
    await t.queue.runAll((name) => name === JOB_NAMES.reply)
    expect(ai.runs.length).toBe(runs + 1)
    expect(ai.runs.at(-1)?.inbound.text).toContain('Chía')
    const leads = await leadsWith(A.tenantId, p)
    expect(leads).toHaveLength(1)
    // respondió → ya es lead (el asistente lo había encendido una persona: se respeta).
    expect(leads[0]?.lead_since).not.toBeNull()
  })
})

describe('API de Meta (Cloud API)', () => {
  it('no se puede comprobar antes: exige la plantilla; un 131026 al enviar no deja nada', async () => {
    const p = phone()
    const c = await check(M.client, p)
    expect(c.body.data).toMatchObject({
      status: 'unverifiable',
      requiresTemplate: true,
      verified: false,
    })
    expect(c.body.data.templatePreview).toContain('te escribe')
    provider.state.noWhatsapp.add(p.slice(1))
    const res = await M.client.post('/v1/inbox/new-chat', { phone: p, ...AUTH })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: { code: 'NO_WHATSAPP' } })
    expect(await leadsWith(M.tenantId, p)).toHaveLength(0)
  })

  it('con WhatsApp: sale la plantilla, el chat queda esperando la respuesta (texto libre → 409)', async () => {
    const p = phone()
    const res = await M.client.post<NewChatResult>('/v1/inbox/new-chat', {
      phone: p,
      text: 'esto se ignora',
      ...AUTH,
    })
    expect(res.status).toBe(201)
    expect(provider.sent).toContainEqual(
      expect.objectContaining({ kind: 'template', to: p.slice(1) }),
    )
    const id = res.body.data.conversationId
    expect((await convOf(id))?.reopen_sent_at).not.toBeNull()
    expect(res.body.data.item.window.action).toBe('wait')
    const more = await M.client.post(`/v1/conversations/${id}/messages`, { content: 'Hola' })
    expect(more.status).toBe(409)
    expect(more.body).toMatchObject({ error: { code: 'WINDOW_CLOSED' } })
  })

  it('el 131026 que llega DESPUÉS por el webhook de estado borra el contacto nacido con ese chat', async () => {
    const p = phone()
    const res = await M.client.post<NewChatResult>('/v1/inbox/new-chat', { phone: p, ...AUTH })
    const [m] = await t.admin<{ whatsapp_message_id: string }[]>`
      select whatsapp_message_id from public.messages where conversation_id = ${res.body.data.conversationId}`
    const body = {
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                statuses: [
                  { id: m?.whatsapp_message_id, status: 'failed', errors: [{ code: 131026 }] },
                ],
              },
            },
          ],
        },
      ],
    }
    const applied = await rollbackUndeliverable(
      t.deps,
      { id: channelM, tenantId: M.tenantId },
      body,
    )
    expect(applied).toBe(1)
    expect(await leadsWith(M.tenantId, p)).toHaveLength(0)
  })
})

describe('permisos y paridad', () => {
  it('solo lectura no comprueba ni crea; otra inmobiliaria no ve el chat (404)', async () => {
    const ro = await check(reader.client, phone())
    expect(ro.status).toBe(403)
    const res = await A.client.post<NewChatResult>('/v1/inbox/new-chat', {
      phone: phone(),
      text: 'Hola',
      ...AUTH,
    })
    const id = res.body.data.conversationId
    const other = await B.client.get(`/v1/inbox/${id}`)
    expect(other.status).toBe(404)
    const mine = await reader.client.get<InboxItem>(`/v1/inbox/${id}`)
    expect(mine.status).toBe(200)
    expect(mine.body.data.lead.phone).toMatch(/•/)
  })
})
