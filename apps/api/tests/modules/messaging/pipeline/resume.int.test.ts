import type { ReleaseConversationResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../../src/integrations/testing'
import { dispatchOutbox } from '../../../../src/jobs/outbox'
import { tryKeyLock } from '../../../../src/modules/messaging/locks'
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../../support/int-app'
import { addMessage, seedConversation } from '../../inbox/inbox.test-helper'
import { addMember } from '../../users/team.test-helper'

/*
 * Al devolverle el control al Empleado IA: si lo último es del cliente (y tiene menos de
 * N horas) corre UN turno normal con todo lo pendiente; si es del equipo, espera. Mismas reglas
 * que un mensaje entrante (bloqueo, ventana de Meta) y sin dobles turnos. una escalación
 * abierta ya no lo deja encendido y en silencio.
 */

const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let M: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let channelA = ''
let channelM = ''
let reader: { client: Client }
let agent: { client: Client }

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app, 'Devolver control QR')
  M = await registerTenant(t.app, 'Devolver control Meta')
  B = await registerTenant(t.app, 'Devolver control ajena')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
  channelM = await connectDefaultChannel(t, M.tenantId, 'meta')
  reader = await addMember(t as unknown as IntApp, A.client, 'read_only')
  agent = await addMember(t as unknown as IntApp, A.client, 'agent')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  t.queue.clear()
  // Nada de una prueba se cuela en la siguiente (eventos del outbox ya despachados).
  clock.set(new Date(Date.now() + 10_000)) // más que el silencio de 8 s
  await dispatchOutbox(t.deps)
  t.queue.clear()
})

/** Conversación en pausa (una persona la atendía) con su historial, de lo más viejo a lo nuevo. */
async function pausedChat(
  tenantId: string,
  channelId: string,
  history: { role: 'user' | 'assistant' | 'system'; text: string; minutesAgo: number }[],
) {
  const [first, ...rest] = history
  const c = await seedConversation(t, tenantId, {
    channelId,
    botPaused: true,
    text: first?.text ?? 'Hola',
    inboundHoursAgo: (first?.minutesAgo ?? 60) / 60,
  })
  for (const m of rest) {
    await addMessage(t, tenantId, c.convId, m.role, m.text, {
      minutesAgo: m.minutesAgo,
      channelId: m.role === 'user' ? channelId : null,
    })
  }
  return c
}

const release = (client: Client, convId: string) =>
  client.post<ReleaseConversationResult>(`/v1/conversations/${convId}/release`)

/** El outbox procesa la reactivación y corren los turnos encolados. */
async function settle() {
  await dispatchOutbox(t.deps)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const traces = (convId: string) =>
  t.admin<{ trigger: string; outcome: string }[]>`
    select trigger, outcome from public.assistant_turn_traces where conversation_id = ${convId}`

describe('turno al devolver el control', () => {
  it('lo último es del cliente: corre UN turno con todos sus mensajes pendientes', async () => {
    const c = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: 'Hola, busco casa', minutesAgo: 90 },
      { role: 'assistant', text: 'Hola, soy Laura, te ayudo', minutesAgo: 80 },
      { role: 'user', text: '¿tienen en Laureles?', minutesAgo: 30 },
      { role: 'system', text: 'Nota interna del equipo', minutesAgo: 20 },
      { role: 'user', text: 'de 3 habitaciones', minutesAgo: 10 },
    ])
    const res = await release(A.client, c.convId)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      botPaused: false,
      assistantResume: { action: 'reply', reason: null, hours: 0 },
    })
    await settle()
    expect(ai.runs).toHaveLength(1)
    // Lo que la persona ya respondió no vuelve como pendiente.
    expect(ai.runs[0]?.inbound.text).toBe('¿tienen en Laureles?\nde 3 habitaciones')
    expect(provider.texts()).toEqual(['Respuesta a: ¿tienen en Laureles?\n\nde 3 habitaciones'])
    expect(provider.sent.some((s) => s.kind === 'presence')).toBe(true)
    expect(await traces(c.convId)).toEqual([{ trigger: 'resume', outcome: 'replied' }])
  })

  it('lo último es del equipo: no corre; luego el cliente escribe y solo eso queda pendiente', async () => {
    const c = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: 'Hola, busco apartamento', minutesAgo: 60 },
      { role: 'assistant', text: 'Te escribo en un momento', minutesAgo: 50 },
    ])
    const res = await release(A.client, c.convId)
    expect(res.body.data.assistantResume).toEqual({
      action: 'none',
      reason: 'answered',
      hours: null,
    })
    await settle()
    expect(ai.runs).toHaveLength(0)
    expect(provider.texts()).toEqual([])

    await t.deps.integrations.queue.send(JOB_NAMES.inbound, {
      ...serializeInbound({
        tenantId: A.tenantId,
        channelId: channelA,
        provider: 'evolution',
        from: c.phone,
        replyTo: c.phone.slice(1),
        messageId: `RESUME-${Date.now()}`,
        type: 'text',
        text: 'gracias, ¿y el precio?',
        mediaRef: null,
        fromMe: false,
        isGroup: false,
        buttonPayload: null,
        senderName: null,
        timestamp: new Date(),
      }),
    })
    await t.queue.runAll((n) => n === JOB_NAMES.inbound)
    clock.set(new Date(Date.now() + 60_000))
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    expect(ai.runs.map((r) => r.inbound.text)).toEqual(['gracias, ¿y el precio?'])
  })

  it('el mensaje del cliente tiene más de N horas: no corre y el panel recibe las horas; N es editable', async () => {
    const c = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: '¿Siguen disponibles?', minutesAgo: 30 * 60 },
    ])
    const res = await release(A.client, c.convId)
    expect(res.body.data.assistantResume).toEqual({ action: 'stale', reason: null, hours: 30 })
    await settle()
    expect(ai.runs).toHaveLength(0)

    // El admin sube el límite a 48 h (Configuración › Bandeja): ahora sí lo atiende.
    const patch = await A.client.patch('/v1/tenant', {
      settings: { inbox: { assistant_resume_max_hours: 48 } },
    })
    expect(patch.status).toBe(200)
    await A.client.post(`/v1/conversations/${c.convId}/take`, {})
    const again = await release(A.client, c.convId)
    expect(again.body.data.assistantResume).toMatchObject({ action: 'reply', hours: 30 })
    await settle()
    expect(ai.runs).toHaveLength(1)
    await A.client.patch('/v1/tenant', { settings: { inbox: { assistant_resume_max_hours: 24 } } })
  })

  it('contacto bloqueado: no corre', async () => {
    const blocked = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: 'hola', minutesAgo: 5 },
    ])
    await t.admin`insert into public.contact_blocks (tenant_id, channel, contact_id, lead_id)
      values (${A.tenantId}, 'whatsapp', ${blocked.phone}, ${blocked.leadId})`
    expect((await release(A.client, blocked.convId)).body.data.assistantResume).toMatchObject({
      action: 'none',
      reason: 'blocked',
    })
    await settle()
    expect(ai.runs).toHaveLength(0)
  })

  it('Con una escalación abierta, encenderlo responde YA («se prendía y no contestaba»)', async () => {
    // Soltar el chat desde la Bandeja.
    const escalated = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: 'quiero hablar con alguien', minutesAgo: 5 },
    ])
    await t.admin`insert into public.escalations (tenant_id, lead_id, conversation_id, reason, status)
      values (${A.tenantId}, ${escalated.leadId}, ${escalated.convId}, 'other', 'open')`
    await t.admin`update public.conversations set status = 'escalated' where id = ${escalated.convId}`
    expect((await release(A.client, escalated.convId)).body.data.assistantResume).toMatchObject({
      action: 'reply',
    })
    await settle()
    expect(ai.runs).toHaveLength(1)
    expect(provider.texts()).toEqual(['Respuesta a: quiero hablar con alguien'])

    // El interruptor «Empleado IA» del chat (sin soltarlo), con el chat aún marcado «escalado».
    provider.clear()
    ai.runs.splice(0)
    const toggled = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: '¿siguen ahí?', minutesAgo: 3 },
    ])
    await t.admin`insert into public.escalations (tenant_id, lead_id, conversation_id, reason, status)
      values (${A.tenantId}, ${toggled.leadId}, ${toggled.convId}, 'other', 'open')`
    await t.admin`update public.conversations set status = 'escalated' where id = ${toggled.convId}`
    const on = await A.client.post(`/v1/conversations/${toggled.convId}/bot/resume`)
    expect(on.status).toBe(200)
    await settle()
    expect(ai.runs).toHaveLength(1)
    expect(provider.texts()).toEqual(['Respuesta a: ¿siguen ahí?'])
    // La escalación sigue abierta para el equipo (encender la IA no la resuelve).
    const [esc] = await t.admin<{ status: string }[]>`
      select status from public.escalations where conversation_id = ${toggled.convId}`
    expect(esc?.status).toBe('open')
  })

  it('API de Meta fuera de la ventana de 24 h: no corre aunque el límite sea mayor', async () => {
    await M.client.patch('/v1/tenant', { settings: { inbox: { assistant_resume_max_hours: 72 } } })
    const old = await pausedChat(M.tenantId, channelM, [
      { role: 'user', text: '¿Me llaman?', minutesAgo: 30 * 60 },
    ])
    expect((await release(M.client, old.convId)).body.data.assistantResume).toMatchObject({
      action: 'none',
      reason: 'window_closed',
    })
    const recent = await pausedChat(M.tenantId, channelM, [
      { role: 'user', text: '¿Me llaman?', minutesAgo: 60 },
    ])
    expect((await release(M.client, recent.convId)).body.data.assistantResume).toMatchObject({
      action: 'reply',
    })
    await settle()
    expect(ai.runs).toHaveLength(1)
  })

  it('doble activación o el cliente escribe a la vez: un solo turno', async () => {
    const c = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: 'hola', minutesAgo: 20 },
    ])
    await release(A.client, c.convId)
    await A.client.post(`/v1/conversations/${c.convId}/take`, {})
    await release(A.client, c.convId)
    // Y el cliente escribe en ese mismo momento.
    await t.deps.integrations.queue.send(JOB_NAMES.inbound, {
      ...serializeInbound({
        tenantId: A.tenantId,
        channelId: channelA,
        provider: 'evolution',
        from: c.phone,
        replyTo: c.phone.slice(1),
        messageId: `BOTH-${Date.now()}`,
        type: 'text',
        text: '¿hay alguien?',
        mediaRef: null,
        fromMe: false,
        isGroup: false,
        buttonPayload: null,
        senderName: null,
        timestamp: new Date(),
      }),
    })
    await t.queue.runAll((n) => n === JOB_NAMES.inbound)
    await dispatchOutbox(t.deps)
    expect(t.queue.pending.filter((j) => j.name === JOB_NAMES.reply)).toHaveLength(1)
    clock.set(new Date(Date.now() + 60_000))
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    await dispatchOutbox(t.deps)
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    expect(ai.runs).toHaveLength(1)
    expect(ai.runs[0]?.inbound.text).toBe('hola\n¿hay alguien?')
    expect(provider.texts()).toHaveLength(1)
  })

  it('el mismo chat con otra clave del cliente (teléfono o LID) no corre a la vez: lock por conversación', async () => {
    const c = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: '¿me ayudan?', minutesAgo: 5 },
    ])
    await release(A.client, c.convId)
    const busy = await tryKeyLock(t.deps, `wa-reply-conv:${c.convId}`)
    expect(busy).not.toBeNull()
    await settle()
    expect(ai.runs).toHaveLength(0)
    expect(t.queue.pending.filter((j) => j.name === JOB_NAMES.reply)).toEqual([
      expect.objectContaining({ opts: expect.objectContaining({ startAfterSeconds: 3 }) }),
    ])
    await busy?.()
    await t.queue.runAll((n) => n === JOB_NAMES.reply)
    expect(ai.runs.map((r) => r.inbound.text)).toEqual(['¿me ayudan?'])
  })

  it('#ia on desde el celular también atiende lo pendiente', async () => {
    const c = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: '¿atienden hoy?', minutesAgo: 15 },
    ])
    await t.admin`update public.conversations set bot_paused_reason = 'manual' where id = ${c.convId}`
    await t.deps.integrations.queue.send(JOB_NAMES.inbound, {
      ...serializeInbound({
        tenantId: A.tenantId,
        channelId: channelA,
        provider: 'evolution',
        from: c.phone,
        replyTo: c.phone.slice(1),
        messageId: `IAON-${Date.now()}`,
        type: 'text',
        text: '#ia on',
        mediaRef: null,
        fromMe: true,
        isGroup: false,
        buttonPayload: null,
        senderName: null,
        timestamp: new Date(),
      }),
    })
    await t.queue.runAll((n) => n === JOB_NAMES.inbound)
    await settle()
    expect(ai.runs.map((r) => r.inbound.text)).toEqual(['¿atienden hoy?'])
  })
})

describe('paridad de permisos', () => {
  it('solo lectura no devuelve el chat ni ve la decisión; otra inmobiliaria recibe 404', async () => {
    const c = await pausedChat(A.tenantId, channelA, [
      { role: 'user', text: 'hola', minutesAgo: 5 },
    ])
    expect((await release(reader.client, c.convId)).status).toBe(403)
    expect((await release(B.client, c.convId)).status).toBe(404)
    expect((await release(agent.client, c.convId)).body.data.assistantResume.action).toBe('reply')
  })

  it('el límite de horas lo edita solo el admin', async () => {
    const body = { settings: { inbox: { assistant_resume_max_hours: 12 } } }
    expect((await agent.client.patch('/v1/tenant', body)).status).toBe(403)
    // Solo lectura ni siquiera ve la Configuración: el 404 genérico.
    expect((await reader.client.patch('/v1/tenant', body)).status).toBe(404)
    const tenant = await A.client.get<{
      settings: { inbox: { assistant_resume_max_hours: number } }
    }>('/v1/tenant')
    expect(tenant.body.data.settings.inbox.assistant_resume_max_hours).toBe(24)
    const bad = await A.client.patch('/v1/tenant', {
      settings: { inbox: { assistant_resume_max_hours: 500 } },
    })
    expect(bad.status).toBe(400)
  })
})
