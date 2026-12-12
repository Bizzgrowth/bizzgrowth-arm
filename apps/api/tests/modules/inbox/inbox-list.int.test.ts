import {
  type InboxCounts,
  type InboxItem,
  type InboxPage,
  inboxCountsSchema,
  inboxItemSchema,
  inboxPageSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'
import { addMessage, defaultNumberId, type SeedConv, seedConversation } from './inbox.test-helper'

/*
 * Bandeja: lista por cursor, filtros, conteos, leído personal, redacción por rol y
 * aislamiento entre inmobiliarias (2 tenants). La matriz ruta × rol completa (incluidas las API
 * keys: 404) la cubre `security/route-matrix.int.test.ts` sobre `route-policies.ts`.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: { client: Client; id: string }
let reader: Client
let channelA = ''
const convs: Record<string, SeedConv> = {}

const list = async (c: Client, qs = '') => {
  const res = await c.get<InboxPage>(`/v1/inbox${qs ? `?${qs}` : ''}`)
  expect(res.status).toBe(200)
  return inboxPageSchema.parse(res.body.data)
}
const counts = async (c: Client, qs = '') => {
  const res = await c.get<InboxCounts>(`/v1/inbox/counts${qs ? `?${qs}` : ''}`)
  expect(res.status).toBe(200)
  return inboxCountsSchema.parse(res.body.data)
}
const ids = (p: InboxPage) => p.items.map((i) => i.conversationId)

beforeAll(async () => {
  t = await buildTestApp({ provider: fakeProvider('evolution'), clock: testClock() })
  A = await registerTenant(t.app, 'Bandeja Lista A')
  B = await registerTenant(t.app, 'Bandeja Lista B')
  const app = t as unknown as IntApp
  agent = await addMember(app, A.client, 'agent', 'Andrés Asesor')
  reader = (await addMember(app, A.client, 'read_only')).client
  channelA = await connectDefaultChannel(t, A.tenantId)
  await connectDefaultChannel(t, B.tenantId)
  convs.old = await seedConversation(t, A.tenantId, {
    name: 'Laura Antigua',
    channelId: channelA,
    inboundHoursAgo: 5,
  })
  convs.paused = await seedConversation(t, A.tenantId, {
    name: 'Pedro Pausado',
    channelId: channelA,
    inboundHoursAgo: 4,
    botPaused: true,
  })
  convs.escalated = await seedConversation(t, A.tenantId, {
    name: 'Eva Escalada',
    channelId: channelA,
    inboundHoursAgo: 3,
    status: 'escalated',
  })
  convs.mine = await seedConversation(t, A.tenantId, {
    name: 'Mario Asignado',
    channelId: channelA,
    inboundHoursAgo: 2,
    assignedTo: agent.id,
  })
  convs.ig = await seedConversation(t, A.tenantId, {
    name: 'Iris Instagram',
    channel: 'instagram',
    inboundHoursAgo: 1.5,
  })
  convs.contact = await seedConversation(t, A.tenantId, {
    name: 'Carla Contacto',
    channelId: channelA,
    inboundHoursAgo: 1,
    text: 'Mi otro número es +57 300 123 4567 y mi correo carla@correo.test',
  })
  convs.closed = await seedConversation(t, A.tenantId, {
    name: 'Cerrada Vieja',
    channelId: channelA,
    status: 'closed',
  })
  convs.other = await seedConversation(t, B.tenantId, { name: 'Cliente de B' })
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('GET /v1/inbox', () => {
  it('Lista TODAS las no archivadas (cerradas por inactividad incluidas), más recientes primero', async () => {
    const page = await list(A.client)
    expect(ids(page)).toEqual([
      convs.closed?.convId,
      convs.contact?.convId,
      convs.ig?.convId,
      convs.mine?.convId,
      convs.escalated?.convId,
      convs.paused?.convId,
      convs.old?.convId,
    ])
    const item = page.items.find((i) => i.conversationId === convs.mine?.convId) as InboxItem
    expect(item).toMatchObject({
      lead: { name: 'Mario Asignado', channel: 'whatsapp', assignedTo: agent.id },
      lastMessage: { preview: 'Hola, me interesa', role: 'user' },
      unread: true,
      botPaused: false,
      escalated: false,
      takenBy: null,
      window: { state: 'open', action: 'reply', reopenSentAt: null },
      route: { numberId: await defaultNumberId(t, A.tenantId), provider: 'evolution' },
    })
    expect(item.lead.phone).toBe(convs.mine?.phone)
  })

  it('cursor: recorre todo sin repetir ni perder filas', async () => {
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: InboxPage = await list(
        A.client,
        `limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      )
      seen.push(...ids(page))
      cursor = page.nextCursor
    } while (cursor)
    expect(seen).toEqual(ids(await list(A.client)))
    expect((await A.client.get('/v1/inbox?cursor=basura')).status).toBe(400)
  })

  it('filtros: canal, asistente, escaladas, mías, búsqueda, bandeja y cerradas', async () => {
    expect(ids(await list(A.client, 'channel=instagram'))).toEqual([convs.ig?.convId])
    expect(ids(await list(A.client, 'bot=paused'))).toEqual([convs.paused?.convId])
    expect(ids(await list(A.client, 'escalated=true'))).toEqual([convs.escalated?.convId])
    expect(ids(await list(agent.client, 'mine=true'))).toEqual([convs.mine?.convId])
    expect(ids(await list(A.client, 'q=pedro'))).toEqual([convs.paused?.convId])
    const numberId = await defaultNumberId(t, A.tenantId)
    expect(ids(await list(A.client, `numberId=${numberId}`))).not.toContain(convs.ig?.convId)
    expect(ids(await list(A.client, 'status=closed'))).toEqual([convs.closed?.convId])
    // «en curso» deja fuera las cerradas; la marca viaja en el item.
    expect(ids(await list(A.client, 'status=open'))).not.toContain(convs.closed?.convId)
    expect(ids(await list(A.client, 'status=open'))).toHaveLength(6)
    const item = (await list(A.client)).items.find((i) => i.conversationId === convs.closed?.convId)
    expect(item?.status).toBe('closed')
    expect((await A.client.get('/v1/inbox?status=cualquiera')).status).toBe(400)
  })

  it('conteos por filtro dentro del canal', async () => {
    expect(await counts(A.client)).toEqual({
      all: 7,
      unread: 7,
      mine: 0,
      escalated: 1,
      paused: 1,
      // archivados por mí y contactos bloqueados.
      archived: 0,
      blocked: 0,
      // chats con contactos que aún no responden (aquí todos son leads).
      contacts: 0,
      // conversaciones que el Empleado IA dejó de atender por spam.
      spam: 0,
    })
    expect((await counts(agent.client)).mine).toBe(1)
    expect(await counts(A.client, 'channel=instagram')).toMatchObject({ all: 1, paused: 0 })
  })

  it('otra inmobiliaria: no ve nada de A y el id ajeno responde el 404 genérico', async () => {
    expect(ids(await list(B.client))).toEqual([convs.other?.convId])
    const foreign = await B.client.get(`/v1/inbox/${convs.old?.convId}`)
    const missing = await B.client.get(`/v1/inbox/${crypto.randomUUID()}`)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)
    const read = await B.client.post(`/v1/conversations/${convs.old?.convId}/read`)
    expect(read.status).toBe(404)
  })
})

describe('leído (estado personal)', () => {
  it('marcar leída la quita de "sin leer" solo para ese usuario; un mensaje nuevo la vuelve', async () => {
    const id = convs.old?.convId ?? ''
    const r = await agent.client.post<{ conversationId: string }>(`/v1/conversations/${id}/read`)
    expect(r.status).toBe(200)
    expect(r.body.data.conversationId).toBe(id)
    const mineView = await agent.client.get<InboxItem>(`/v1/inbox/${id}`)
    expect(inboxItemSchema.parse(mineView.body.data).unread).toBe(false)
    expect((await counts(agent.client)).unread).toBe(6)
    // El admin no lo leyó.
    expect((await A.client.get<InboxItem>(`/v1/inbox/${id}`)).body.data.unread).toBe(true)
    expect(ids(await list(agent.client, 'unread=false'))).toEqual([id])
    // Entra otro mensaje del cliente.
    await new Promise((r) => setTimeout(r, 20))
    await addMessage(t, A.tenantId, id, 'user', '¿Sigue disponible?', { channelId: channelA })
    expect((await agent.client.get<InboxItem>(`/v1/inbox/${id}`)).body.data.unread).toBe(true)
  })

  it('solo lectura también marca leído (no es una escritura de negocio)', async () => {
    const res = await reader.post(`/v1/conversations/${convs.mine?.convId}/read`)
    expect(res.status).toBe(200)
  })
})

describe('redacción por rol (paridad con leads)', () => {
  it('solo lectura: teléfono enmascarado y contactos de la vista previa enmascarados', async () => {
    const page = await list(reader)
    const item = page.items.find((i) => i.conversationId === convs.contact?.convId)
    expect(item?.lead.phone).toMatch(/^\+57•+\d{2}$/)
    expect(item?.lastMessage?.preview).not.toContain('300 123 4567')
    expect(item?.lastMessage?.preview).not.toContain('carla@correo.test')
    const full = (await list(agent.client)).items.find(
      (i) => i.conversationId === convs.contact?.convId,
    )
    expect(full?.lastMessage?.preview).toContain('+57 300 123 4567')
  })

  it('solo lectura no toma, no suelta, no responde ni envía la plantilla (403)', async () => {
    const id = convs.old?.convId
    expect((await reader.post(`/v1/conversations/${id}/take`, {})).status).toBe(403)
    expect((await reader.post(`/v1/conversations/${id}/release`)).status).toBe(403)
    expect((await reader.post(`/v1/conversations/${id}/template`)).status).toBe(403)
    expect(
      (await reader.post(`/v1/conversations/${id}/messages`, { content: 'Hola' })).status,
    ).toBe(403)
  })
})
