import type {
  ContactProfile,
  InboxCounts,
  InboxItem,
  InboxLabel,
  InboxPage,
  QuickReply,
} from '@inmobiliaria/contracts'
import { contactProfileSchema, inboxPageSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
} from '../../../src/integrations/testing'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { addMessage, seedConversation } from './inbox.test-helper'

/*
 * Herramientas de la bandeja: fijar / archivar / no leído (personales), etiquetas y
 * respuestas rápidas (CRUD + permisos), límites del anti-spam, eliminar chat (lógico, auditado y
 * recuperable por un admin), perfil del contacto y pestañas Multimedia/Documentos/Enlaces,
 * búsqueda dentro del chat. Con 2 inmobiliarias y 3 roles.
 */

const provider = fakeProvider('evolution')
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: { client: Client; id: string }
let reader: { client: Client; id: string }
let channelA = ''

beforeAll(async () => {
  t = await buildTestApp({ provider })
  A = await registerTenant(t.app, 'Herramientas A')
  B = await registerTenant(t.app, 'Herramientas B')
  const app = t as unknown as IntApp
  agent = await addMember(app, A.client, 'agent', 'Ana Asesora')
  reader = await addMember(app, A.client, 'read_only', 'Rita Lectura')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const list = async (c: Client, q = '') => {
  const res = await c.get<InboxPage>(`/v1/inbox${q}`)
  return inboxPageSchema.parse(res.body.data)
}
const ids = (p: InboxPage) => p.items.map((i) => i.conversationId)

describe('estado personal: fijar, archivar, no leído', () => {
  it('fijar sube el chat aparte (máx. 3) solo para quien lo fija', async () => {
    const a = await seedConversation(t, A.tenantId, { channelId: channelA })
    const pin = await agent.client.post<InboxItem>(`/v1/conversations/${a.convId}/pin`, {
      pinned: true,
    })
    expect(pin.status).toBe(200)
    expect(pin.body.data.pinned).toBe(true)
    const mine = await list(agent.client)
    expect(mine.pinned.map((i) => i.conversationId)).toEqual([a.convId])
    expect(ids(mine)).not.toContain(a.convId)
    const other = await list(A.client)
    expect(other.pinned).toHaveLength(0)
    expect(ids(other)).toContain(a.convId)
    for (let i = 0; i < 2; i++) {
      const s = await seedConversation(t, A.tenantId, { channelId: channelA })
      await agent.client.post(`/v1/conversations/${s.convId}/pin`, { pinned: true })
    }
    const extra = await seedConversation(t, A.tenantId, { channelId: channelA })
    const fourth = await agent.client.post(`/v1/conversations/${extra.convId}/pin`, {
      pinned: true,
    })
    expect(fourth.status).toBe(409)
  })

  it('archivar lo saca de la lista hasta que el cliente vuelve a escribir', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    await reader.client.post(`/v1/conversations/${c.convId}/read`)
    const arch = await reader.client.post<InboxItem>(`/v1/conversations/${c.convId}/archive`, {
      archived: true,
    })
    expect(arch.body.data.archived).toBe(true)
    expect(ids(await list(reader.client))).not.toContain(c.convId)
    expect(ids(await list(reader.client, '?archived=true'))).toContain(c.convId)
    const counts = await reader.client.get<InboxCounts>('/v1/inbox/counts')
    expect(counts.body.data.archived).toBeGreaterThanOrEqual(1)
    await addMessage(t, A.tenantId, c.convId, 'user', 'Sigo interesado', { minutesAgo: -1 })
    expect(ids(await list(reader.client))).toContain(c.convId)
  })

  it('marcar como no leído lo deja sin leer hasta abrirlo', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    await agent.client.post(`/v1/conversations/${c.convId}/read`)
    const un = await agent.client.post<InboxItem>(`/v1/conversations/${c.convId}/unread`)
    expect(un.body.data.unread).toBe(true)
    expect(ids(await list(agent.client, '?unread=true'))).toContain(c.convId)
    await agent.client.post(`/v1/conversations/${c.convId}/read`)
    expect(ids(await list(agent.client, '?unread=true'))).not.toContain(c.convId)
  })
})

describe('etiquetas', () => {
  it('el admin las crea (nombre único), el asesor las pone, todos filtran; otra inmobiliaria no', async () => {
    const created = await A.client.post<InboxLabel>('/v1/inbox/labels', {
      name: 'Cliente VIP',
      color: 'amber',
    })
    expect(created.status).toBe(201)
    const dup = await A.client.post('/v1/inbox/labels', { name: 'cliente vip' })
    expect(dup.status).toBe(409)
    expect((await agent.client.post('/v1/inbox/labels', { name: 'X' })).status).toBe(403)
    const labelId = created.body.data.id
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    const put = await agent.client.put<InboxItem>(`/v1/conversations/${c.convId}/labels`, {
      labelIds: [labelId],
    })
    expect(put.status).toBe(200)
    expect(put.body.data.labels).toEqual([{ id: labelId, name: 'Cliente VIP', color: 'amber' }])
    expect(ids(await list(reader.client, `?labelId=${labelId}`))).toEqual([c.convId])
    expect(
      (await reader.client.put(`/v1/conversations/${c.convId}/labels`, { labelIds: [] })).status,
    ).toBe(403)
    const foreign = await B.client.put(`/v1/conversations/${c.convId}/labels`, { labelIds: [] })
    expect(foreign.status).toBe(404)
    const bLabel = await B.client.post<InboxLabel>('/v1/inbox/labels', { name: 'De B' })
    const cross = await agent.client.put(`/v1/conversations/${c.convId}/labels`, {
      labelIds: [bLabel.body.data.id],
    })
    expect(cross.status).toBe(404)
    const listed = await reader.client.get<{ items: InboxLabel[] }>('/v1/inbox/labels')
    expect(listed.body.data.items).toEqual([
      expect.objectContaining({ id: labelId, count: 1, color: 'amber' }),
    ])
    expect((await A.client.del(`/v1/inbox/labels/${labelId}`)).status).toBe(200)
    expect((await A.client.get<InboxItem>(`/v1/inbox/${c.convId}`)).body.data.labels).toEqual([])
  })
})

describe('respuestas rápidas y límites', () => {
  it('CRUD solo del admin; las usa quien responde; solo lectura no las ve', async () => {
    const res = await A.client.post<QuickReply>('/v1/inbox/quick-replies', {
      shortcut: 'Saludo',
      title: 'Saludo inicial',
      body: 'Hola {cliente}, soy {asesor} de {inmobiliaria}.',
    })
    expect(res.status).toBe(201)
    expect(res.body.data.shortcut).toBe('saludo')
    const bad = await A.client.post('/v1/inbox/quick-replies', {
      shortcut: 'con espacio',
      title: 'x',
      body: 'x',
    })
    expect(bad.status).toBe(400)
    expect(
      (await agent.client.post('/v1/inbox/quick-replies', { shortcut: 'a', title: 'a', body: 'a' }))
        .status,
    ).toBe(403)
    const used = await agent.client.get<{ items: QuickReply[] }>('/v1/inbox/quick-replies')
    expect(used.body.data.items.map((q) => q.shortcut)).toEqual(['saludo'])
    expect((await reader.client.get('/v1/inbox/quick-replies')).status).toBe(403)
    expect(
      (await B.client.get<{ items: QuickReply[] }>('/v1/inbox/quick-replies')).body.data.items,
    ).toEqual([])
    const patched = await A.client.patch<QuickReply>(
      `/v1/inbox/quick-replies/${res.body.data.id}`,
      {
        title: 'Saludo',
      },
    )
    expect(patched.body.data.title).toBe('Saludo')
    expect((await B.client.del(`/v1/inbox/quick-replies/${res.body.data.id}`)).status).toBe(404)
    expect((await A.client.del(`/v1/inbox/quick-replies/${res.body.data.id}`)).status).toBe(200)
  })

  it('límites: el asesor los lee, solo el admin los cambia; solo lectura no los ve', async () => {
    const got = await agent.client.get('/v1/inbox/settings')
    expect(got.body.data).toMatchObject({
      proactiveMaxPer24h: 2,
      newChatsPerDay: 20,
      unansweredMax: 2,
    })
    expect((await agent.client.patch('/v1/inbox/settings', { unansweredMax: 3 })).status).toBe(403)
    expect((await reader.client.get('/v1/inbox/settings')).status).toBe(404)
    expect((await A.client.patch('/v1/inbox/settings', { unansweredMax: 9 })).status).toBe(400)
  })
})

describe('eliminar chat (lógico)', () => {
  it('lo oculta a todos, queda auditado y solo un admin lo recupera', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    const del = await agent.client.del(`/v1/conversations/${c.convId}`)
    expect(del.status).toBe(200)
    expect(ids(await list(A.client))).not.toContain(c.convId)
    expect((await A.client.get(`/v1/inbox/${c.convId}`)).status).toBe(404)
    const [audit] = await t.admin<{ action: string }[]>`
      select action from public.audit_log where entity_id = ${c.convId} and action = 'conversation.deleted'`
    expect(audit?.action).toBe('conversation.deleted')
    const [lead] = await t.admin`select id from public.leads where id = ${c.leadId}`
    expect(lead).toBeDefined()
    expect((await agent.client.get('/v1/inbox/deleted')).status).toBe(403)
    expect((await reader.client.post(`/v1/conversations/${c.convId}/restore`)).status).toBe(403)
    const deleted = await A.client.get<{ items: { conversationId: string }[] }>('/v1/inbox/deleted')
    expect(deleted.body.data.items.map((i) => i.conversationId)).toContain(c.convId)
    expect((await B.client.post(`/v1/conversations/${c.convId}/restore`)).status).toBe(404)
    const back = await A.client.post<InboxItem>(`/v1/conversations/${c.convId}/restore`)
    expect(back.status).toBe(200)
    expect(back.body.data.status).toBe('active')
    expect(ids(await list(A.client))).toContain(c.convId)
  })

  it('solo lectura no elimina', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    expect((await reader.client.del(`/v1/conversations/${c.convId}`)).status).toBe(403)
  })
})

describe('perfil, adjuntos y búsqueda', () => {
  it('perfil por QR con info del proveedor; solo lectura ve el número enmascarado', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA, name: 'Pedro Perfil' })
    await t.admin`update public.messages set media_url = '/media/a.jpg', media_type = 'image'
      where conversation_id = ${c.convId}`
    await addMessage(t, A.tenantId, c.convId, 'user', 'Mira https://ejemplo.co/casa y llámame')
    const res = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(res.status).toBe(200)
    expect(contactProfileSchema.parse(res.body.data)).toMatchObject({
      source: 'evolution',
      name: 'Pedro Perfil',
      profileName: 'Perfil de prueba',
      about: 'Disponible',
      phone: c.phone,
      hiddenNumber: false,
      blockScope: 'provider',
      counts: { media: 1, documents: 0, links: 1, appointments: 0 },
    })
    const ro = await reader.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    expect(ro.body.data.phone).toMatch(/•/)
    expect((await B.client.get(`/v1/inbox/${c.convId}/profile`)).status).toBe(404)
    const media = await A.client.get<{ items: { mediaType: string }[] }>(
      `/v1/inbox/${c.convId}/attachments?kind=media`,
    )
    expect(media.body.data.items).toEqual([expect.objectContaining({ mediaType: 'image' })])
    const links = await A.client.get<{ items: { urls: string[] }[] }>(
      `/v1/inbox/${c.convId}/attachments?kind=links`,
    )
    expect(links.body.data.items[0]?.urls).toEqual(['https://ejemplo.co/casa'])
    const found = await A.client.get<{ items: { snippet: string }[] }>(
      `/v1/inbox/${c.convId}/search?q=llámame`,
    )
    expect(found.body.data.items).toHaveLength(1)
    expect((await B.client.get(`/v1/inbox/${c.convId}/search?q=hola`)).status).toBe(404)
  })

  it('sin nombre de perfil en vivo (cuenta personal) usa el que WhatsApp mandó con su mensaje', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    await t.admin`update public.leads set profile_name = 'Carlos C'
      where id = (select lead_id from public.conversations where id = ${c.convId})`
    provider.state.profileName = null
    try {
      const res = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({ source: 'evolution', profileName: 'Carlos C' })
    } finally {
      provider.state.profileName = 'Perfil de prueba'
    }
  })

  it('El @usuario que entrega nuestra Evolution se guarda en el contacto (sin «@»)', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.profileUsername = '@usuario.demo'
    try {
      const res = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
      expect(res.body.data.channelHandle).toBe('usuario.demo')
      const [lead] = await t.admin<{ channel_handle: string | null }[]>`
        select channel_handle from public.leads
        where id = (select lead_id from public.conversations where id = ${c.convId})`
      expect(lead?.channel_handle).toBe('usuario.demo')
      // Un perfil sin username no borra el guardado.
      provider.state.profileUsername = null
      const again = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
      expect(again.body.data.channelHandle).toBe('usuario.demo')
    } finally {
      provider.state.profileUsername = null
    }
  })

  it('el proveedor caído no rompe el perfil: muestra lo del CRM', async () => {
    const c = await seedConversation(t, A.tenantId, { channelId: channelA })
    provider.state.contactsDown = true
    const res = await A.client.get<ContactProfile>(`/v1/inbox/${c.convId}/profile`)
    provider.state.contactsDown = false
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ source: 'crm', about: null, picture: null })
  })
})
