import type { Message } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { MEDIA_JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMessage, seedConversation } from '../inbox/inbox.test-helper'
import { addMember } from '../users/team.test-helper'

/*
 * envío de adjuntos y notas de voz desde la Bandeja y acciones sobre mensajes con las
 * capacidades POR VÍA: Evolution (QR) permite todo; Meta (Cloud API) no edita ni elimina para
 * todos (422 con la explicación, sin tocar nada). Ventana de 24 h, límites de tamaño (vía y
 * Configuración › Bandeja), política de «eliminar para todos», estrella personal y paridad.
 */

const provider = fakeProvider('evolution')
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let M: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let agent2: Client
let readOnly: Client
let channelA = ''
let channelM = ''

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
])
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(30).fill(0)])

function form(bytes: Uint8Array, name: string, type: string, extra: Record<string, string> = {}) {
  const f = new FormData()
  f.append('file', new File([bytes], name, { type }))
  for (const [k, v] of Object.entries(extra)) f.append(k, v)
  return f
}

async function flush() {
  clock.set(new Date(Date.now() + 60_000))
  await dispatchOutbox(t.deps)
}

async function sentMessage(client: Client, convId: string, content: string): Promise<Message> {
  const res = await client.post<Message>(`/v1/conversations/${convId}/messages`, { content })
  expect(res.status).toBe(201)
  await flush()
  const [row] = await t.admin<{ whatsapp_message_id: string }[]>`
    select whatsapp_message_id from public.messages where id = ${res.body.data.id}`
  expect(row?.whatsapp_message_id).toBeTruthy()
  return res.body.data
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  A = await registerTenant(t.app, 'Bandeja Rica QR')
  M = await registerTenant(t.app, 'Bandeja Rica Meta')
  const app = t as unknown as IntApp
  agent = (await addMember(app, A.client, 'agent', 'Ana Asesora')).client
  agent2 = (await addMember(app, A.client, 'agent', 'Beto Asesor')).client
  readOnly = (await addMember(app, A.client, 'read_only')).client
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
  channelM = await connectDefaultChannel(t, M.tenantId, 'meta')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  provider.clear()
  t.queue.clear()
})

describe('adjuntos y notas de voz', () => {
  it('foto PNG: se guarda privada, sale por la vía con pie de foto y cita', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const first = await sentMessage(agent, convId, 'Hola, ¿te sirve esta?')
    provider.clear()
    const res = await agent.call<Message>('POST', `/v1/conversations/${convId}/attachments`, {
      form: form(PNG, 'sala.png', 'image/png', { caption: 'La sala', replyToId: first.id }),
    })
    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({ kind: 'image', deliveryStatus: 'pending' })
    expect(res.body.data.media).toMatchObject({
      mime: 'image/png',
      status: 'ready',
      caption: 'La sala',
    })
    expect(res.body.data.media?.url).toMatch(/\/whatsapp\/out\/.+\.png\?exp=/)
    expect(res.body.data.quoted?.id).toBe(first.id)
    await flush()
    const media = provider.sent.find((s) => s.kind === 'media')
    expect(media?.media).toMatchObject({ type: 'image', caption: 'La sala' })
    expect(media?.opts?.replyTo?.id).toBeTruthy()
  })

  it('nota de voz (WebM del navegador): Evolution la envía como `ptt` sin esperar la conversión', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const res = await agent.call<Message>('POST', `/v1/conversations/${convId}/attachments`, {
      form: form(WEBM, 'nota.webm', 'audio/webm;codecs=opus', {
        voice: 'true',
        durationMs: '4200',
      }),
    })
    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({ kind: 'voice' })
    expect(res.body.data.media).toMatchObject({
      voice: true,
      status: 'processing',
      durationMs: 4200,
    })
    expect(t.queue.pending.some((j) => j.name === MEDIA_JOB_NAMES.message)).toBe(true)
    await flush()
    expect(provider.sent.find((s) => s.kind === 'media')?.media).toMatchObject({
      type: 'audio',
      voice: true,
    })
  })

  it('Meta: la nota de voz espera el OGG/Opus del servicio `media` y luego sale con `voice`', async () => {
    const { convId } = await seedConversation(t, M.tenantId, { channelId: channelM })
    const res = await M.client.call<Message>('POST', `/v1/conversations/${convId}/attachments`, {
      form: form(WEBM, 'nota.webm', 'audio/webm', { voice: 'true' }),
    })
    expect(res.status).toBe(201)
    await flush()
    expect(provider.sent.filter((s) => s.kind === 'media')).toHaveLength(0)
    // El servicio `media` terminó: versión OGG/Opus lista.
    await t.admin`update public.messages set media = media || jsonb_build_object('status', 'ready',
      'sendUrl', '/media/' || tenant_id || '/whatsapp/out/x-voice.ogg') where id = ${res.body.data.id}`
    clock.set(new Date(Date.now() + 10 * 60_000))
    await dispatchOutbox(t.deps)
    const sent = provider.sent.find((s) => s.kind === 'media')
    expect(sent?.media).toMatchObject({ type: 'audio', voice: true })
    expect(sent?.media?.url).toContain('-voice.ogg')
  })

  it('límites: el de la vía (Meta, foto 5 MB) y el de Configuración › Bandeja', async () => {
    const { convId } = await seedConversation(t, M.tenantId, { channelId: channelM })
    const big = new Uint8Array(5 * 1024 * 1024 + 10)
    big.set(PNG)
    const meta = await M.client.call('POST', `/v1/conversations/${convId}/attachments`, {
      form: form(big, 'grande.png', 'image/png'),
    })
    expect(meta.status).toBe(413)
    expect(meta.body.error.message).toContain('5 MB')
    const set = await A.client.patch('/v1/tenant', {
      settings: { inbox: { max_attachment_mb: 1 } },
    })
    expect(set.status).toBe(200)
    const a = await seedConversation(t, A.tenantId, { channelId: channelA })
    const mid = new Uint8Array(1024 * 1024 + 10)
    mid.set(PNG)
    const own = await agent.call('POST', `/v1/conversations/${a.convId}/attachments`, {
      form: form(mid, 'media.png', 'image/png'),
    })
    expect(own.status).toBe(413)
    await A.client.patch('/v1/tenant', { settings: { inbox: { max_attachment_mb: 16 } } })
    const view = await readOnly.get<{ settings: { max_attachment_mb: number } }>(
      '/v1/inbox/media-settings',
    )
    expect(view.body.data.settings.max_attachment_mb).toBe(16)
  })

  it('fuera de 24 h por Meta: 409 WINDOW_CLOSED; solo lectura: 403', async () => {
    const meta = await seedConversation(t, M.tenantId, { channelId: channelM, inboundHoursAgo: 30 })
    const closed = await M.client.call('POST', `/v1/conversations/${meta.convId}/attachments`, {
      form: form(PNG, 'a.png', 'image/png'),
    })
    expect(closed.status).toBe(409)
    expect(closed.body.error.code).toBe('WINDOW_CLOSED')
    const a = await seedConversation(t, A.tenantId, { channelId: channelA })
    const ro = await readOnly.call('POST', `/v1/conversations/${a.convId}/attachments`, {
      form: form(PNG, 'a.png', 'image/png'),
    })
    expect(ro.status).toBe(403)
  })
})

describe('acciones sobre mensajes por vía', () => {
  it('Meta no edita ni elimina para todos: 422 con la explicación y el proveedor no recibe nada', async () => {
    const { convId } = await seedConversation(t, M.tenantId, { channelId: channelM })
    const m = await sentMessage(M.client, convId, 'Precio: 300')
    provider.clear()
    const edit = await M.client.patch(`/v1/conversations/${convId}/messages/${m.id}`, {
      content: 'Precio: 350',
    })
    expect(edit.status).toBe(422)
    expect(edit.body.error.code).toBe('UNSUPPORTED_BY_PROVIDER')
    expect(edit.body.error.message).toContain('Meta')
    const del = await M.client.del(`/v1/conversations/${convId}/messages/${m.id}?for=everyone`)
    expect(del.status).toBe(422)
    expect(provider.sent).toHaveLength(0)
    // Reaccionar sí lo permite la Cloud API.
    const react = await M.client.put<Message>(
      `/v1/conversations/${convId}/messages/${m.id}/reaction`,
      { emoji: '👍' },
    )
    expect(react.status).toBe(200)
    expect(provider.sent.find((s) => s.kind === 'react')).toMatchObject({ emoji: '👍' })
  })

  it('Evolution: reaccionar, editar (15 min) y eliminar para todos según la política', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const m = await sentMessage(agent, convId, 'Visita a las 3')
    const react = await agent.put<Message>(
      `/v1/conversations/${convId}/messages/${m.id}/reaction`,
      { emoji: '🔥' },
    )
    expect(react.body.data.reactions).toEqual([
      expect.objectContaining({ emoji: '🔥', by: 'team' }),
    ])
    const edit = await agent.patch<Message>(`/v1/conversations/${convId}/messages/${m.id}`, {
      content: 'Visita a las 4',
    })
    expect(edit.status).toBe(200)
    expect(edit.body.data).toMatchObject({ content: 'Visita a las 4' })
    expect(provider.sent.find((s) => s.kind === 'edit')).toMatchObject({ text: 'Visita a las 4' })
    // Otro asesor no puede borrar para todos lo ajeno (política por defecto: autor y admins).
    const other = await agent2.del(`/v1/conversations/${convId}/messages/${m.id}?for=everyone`)
    expect(other.status).toBe(403)
    const del = await agent.del<Message>(
      `/v1/conversations/${convId}/messages/${m.id}?for=everyone`,
    )
    expect(del.status).toBe(200)
    // el contenido se conserva en el CRM (trazabilidad), con quién y por dónde.
    expect(del.body.data).toMatchObject({
      deletedBy: 'team',
      deletedVia: 'crm',
      content: 'Visita a las 4',
    })
    expect(provider.sent.find((s) => s.kind === 'delete')?.target).toBeTruthy()
    // Pasados 15 minutos ya no se edita.
    const late = await sentMessage(agent, convId, 'Otro mensaje')
    await t.admin`update public.messages set created_at = now() - interval '20 minutes' where id = ${late.id}`
    const tooLate = await agent.patch(`/v1/conversations/${convId}/messages/${late.id}`, {
      content: 'x',
    })
    expect(tooLate.status).toBe(409)
    expect(tooLate.body.error.code).toBe('OUTSIDE_EDIT_WINDOW')
  })

  it('eliminar para mí: queda como marca para todos, auditado, y el admin lo restaura', async () => {
    const { convId } = await seedConversation(t, A.tenantId, {
      channelId: channelA,
      text: 'mensaje a ocultar',
    })
    const [row] = await t.admin<
      { id: string }[]
    >`select id from public.messages where conversation_id = ${convId}`
    const hide = await agent.del(`/v1/conversations/${convId}/messages/${row?.id}?for=me`)
    expect(hide.status).toBe(200)
    // ya no desaparece: «Mensaje oculto por <asesor>», expandible para el equipo.
    const list = await agent.get<{ items: Message[] }>(`/v1/conversations/${convId}/messages`)
    expect(list.body.data.items[0]).toMatchObject({
      content: 'mensaje a ocultar',
      hiddenByName: 'Ana Asesora',
    })
    expect(list.body.data.items[0]?.hiddenAt).toBeTruthy()
    const restoreAgent = await agent.post(`/v1/conversations/${convId}/messages/${row?.id}/restore`)
    expect(restoreAgent.status).toBe(403)
    const restore = await A.client.post<Message>(
      `/v1/conversations/${convId}/messages/${row?.id}/restore`,
    )
    expect(restore.body.data.hiddenAt).toBeNull()
    const [audit] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where entity_id = ${row?.id ?? ''} and action in ('message.hidden', 'message.restored')`
    expect(audit?.n).toBe(2)
  })

  it('estrella personal (también solo lectura), filtro «Destacados» y reenviar a otro chat', async () => {
    const a = await seedConversation(t, A.tenantId, {
      channelId: channelA,
      text: 'Me interesa el 302',
    })
    const b = await seedConversation(t, A.tenantId, { channelId: channelA })
    const [row] = await t.admin<
      { id: string }[]
    >`select id from public.messages where conversation_id = ${a.convId}`
    const star = await readOnly.put(`/v1/conversations/${a.convId}/messages/${row?.id}/star`, {
      starred: true,
    })
    expect(star.status).toBe(200)
    const mine = await readOnly.get<{ items: Message[] }>(
      `/v1/conversations/${a.convId}/messages?starred=true`,
    )
    expect(mine.body.data.items.map((m) => m.id)).toEqual([row?.id])
    const others = await agent.get<{ items: Message[] }>(
      `/v1/conversations/${a.convId}/messages?starred=true`,
    )
    expect(others.body.data.items).toHaveLength(0)
    const starred = await readOnly.get<{ items: { message: Message }[] }>('/v1/inbox/starred')
    expect(starred.body.data.items[0]?.message.id).toBe(row?.id)
    const fwdRo = await readOnly.post(`/v1/conversations/${a.convId}/messages/${row?.id}/forward`, {
      conversationIds: [b.convId],
    })
    expect(fwdRo.status).toBe(403)
    const fwd = await agent.post<{ items: Message[] }>(
      `/v1/conversations/${a.convId}/messages/${row?.id}/forward`,
      { conversationIds: [b.convId] },
    )
    expect(fwd.status).toBe(201)
    expect(fwd.body.data.items[0]).toMatchObject({ forwarded: true, content: 'Me interesa el 302' })
    // Otra inmobiliaria: mismo 404 que lo inexistente.
    const foreign = await M.client.put(`/v1/conversations/${a.convId}/messages/${row?.id}/star`, {
      starred: true,
    })
    expect(foreign.status).toBe(404)
  })

  it('marcar leído en la Bandeja manda el ✓✓ azul por la vía (Evolution)', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    await addMessage(t, A.tenantId, convId, 'user', 'otro', { channelId: channelA })
    await t.admin`update public.messages set whatsapp_message_id = 'WA-LEIDO' where conversation_id = ${convId} and role = 'user'`
    const res = await agent.post(`/v1/conversations/${convId}/read`)
    expect(res.status).toBe(200)
    await new Promise((r) => setTimeout(r, 300))
    expect(provider.sent.find((s) => s.kind === 'read')?.target).toBe('WA-LEIDO')
  })
})
