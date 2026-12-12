import {
  type DeletedConversation,
  type InboxCounts,
  type InboxItem,
  type InboxPage,
  inboxCountsSchema,
  inboxPageSchema,
  type MessagePage,
  messagePageSchema,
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
import { addMessage, seedConversation } from './inbox.test-helper'

/*
 * UN CHAT POR PERSONA: un contacto con una conversación CERRADA y otra vigente sale UNA vez
 * en la Bandeja (la más reciente), su hilo trae las dos en orden con las conversaciones para el
 * separador, y los filtros, contadores, la búsqueda, eliminar/recuperar y otra inmobiliaria
 * respetan esa fila.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let channelA = ''
let leadId = ''
let oldConv = ''
let newConv = ''
let single = ''

const list = async (c: Client, qs = '') => {
  const res = await c.get<InboxPage>(`/v1/inbox${qs ? `?${qs}` : ''}`)
  expect(res.status).toBe(200)
  return inboxPageSchema.parse(res.body.data)
}
const counts = async (c: Client) => {
  const res = await c.get<InboxCounts>('/v1/inbox/counts')
  expect(res.status).toBe(200)
  return inboxCountsSchema.parse(res.body.data)
}
const rowsOf = (p: InboxPage, lead: string) =>
  [...p.pinned, ...p.items].filter((i) => i.lead.id === lead)
const thread = async (c: Client, conv: string, qs = '') => {
  const res = await c.get<MessagePage>(
    `/v1/conversations/${conv}/messages?thread=contact${qs ? `&${qs}` : ''}`,
  )
  expect(res.status).toBe(200)
  return messagePageSchema.parse(res.body.data)
}

beforeAll(async () => {
  t = await buildTestApp({ provider: fakeProvider('evolution'), clock: testClock() })
  A = await registerTenant(t.app, 'Un chat por persona A')
  B = await registerTenant(t.app, 'Un chat por persona B')
  agent = (await addMember(t as unknown as IntApp, A.client, 'agent', 'Ana Asesora')).client
  channelA = await connectDefaultChannel(t, A.tenantId)
  await connectDefaultChannel(t, B.tenantId)
  // Conversación del 29: cerrada, con 3 mensajes.
  const first = await seedConversation(t, A.tenantId, {
    name: 'Carlos Contreras',
    channelId: channelA,
    inboundHoursAgo: 30,
    text: 'Hola, busco apartamento en Chapinero',
    status: 'closed',
  })
  leadId = first.leadId
  oldConv = first.convId
  await addMessage(t, A.tenantId, oldConv, 'assistant', 'Claro, ¿para cuántas personas?', {
    minutesAgo: 30 * 60 - 1,
  })
  await addMessage(t, A.tenantId, oldConv, 'user', 'Somos dos, gracias', {
    minutesAgo: 30 * 60 - 2,
  })
  await t.admin`update public.conversations set ended_at = now() - interval '29 hours'
    where id = ${oldConv}`
  // Conversación del 30: la vigente del MISMO lead.
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, status)
    values (${A.tenantId}, ${leadId}, 'active') returning id`
  newConv = conv?.id ?? ''
  await addMessage(t, A.tenantId, newConv, 'user', 'Volví: ¿sigue disponible el 406?', {
    minutesAgo: 60,
    channelId: channelA,
  })
  await addMessage(t, A.tenantId, newConv, 'assistant', 'Sí, sigue disponible', { minutesAgo: 59 })
  // Otro contacto con una sola conversación.
  single = (
    await seedConversation(t, A.tenantId, {
      name: 'Laura Sola',
      channelId: channelA,
      inboundHoursAgo: 2,
    })
  ).convId
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('lista: una fila por contacto', () => {
  it('el contacto con 2 conversaciones sale UNA vez, con la vigente', async () => {
    const page = await list(A.client)
    const rows = rowsOf(page, leadId)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.conversationId).toBe(newConv)
    expect(rows[0]?.lastMessage?.preview).toBe('Sí, sigue disponible')
    expect(page.items.map((i) => i.conversationId)).toContain(single)
    // Para el asesor, igual.
    expect(rowsOf(await list(agent), leadId)).toHaveLength(1)
  })

  it('los filtros miran la fila del contacto: abiertas sí, cerradas no', async () => {
    expect(rowsOf(await list(A.client, 'status=open'), leadId)).toHaveLength(1)
    expect(rowsOf(await list(A.client, 'status=closed'), leadId)).toHaveLength(0)
    // La búsqueda tampoco duplica.
    expect(rowsOf(await list(A.client, 'q=Contreras'), leadId)).toHaveLength(1)
  })

  it('los contadores cuentan personas, no conversaciones', async () => {
    const c = await counts(A.client)
    // 2 contactos (Carlos y Laura), aunque hay 3 conversaciones con mensajes.
    expect(c.all).toBe(2)
    expect(c.unread).toBe(2)
  })

  it('una conversación anterior abre la fila del contacto (enlaces viejos)', async () => {
    const res = await A.client.get<InboxItem>(`/v1/inbox/${oldConv}`)
    expect(res.status).toBe(200)
    expect(res.body.data.conversationId).toBe(newConv)
  })

  it('marcar leída la fila deja al contacto sin pendientes', async () => {
    const r = await A.client.post(`/v1/conversations/${newConv}/read`)
    expect(r.status).toBe(200)
    expect((await counts(A.client)).unread).toBe(1)
    expect(rowsOf(await list(A.client, 'unread=true'), leadId)).toHaveLength(0)
  })
})

describe('hilo del contacto', () => {
  it('trae las dos conversaciones en orden, con las conversaciones para el separador', async () => {
    const page = await thread(A.client, newConv)
    expect(page.items.map((m) => m.content)).toEqual([
      'Hola, busco apartamento en Chapinero',
      'Claro, ¿para cuántas personas?',
      'Somos dos, gracias',
      'Volví: ¿sigue disponible el 406?',
      'Sí, sigue disponible',
    ])
    expect(page.items.map((m) => m.conversationId)).toEqual([
      oldConv,
      oldConv,
      oldConv,
      newConv,
      newConv,
    ])
    expect(page.conversations?.map((c) => [c.id, c.status])).toEqual([
      [oldConv, 'closed'],
      [newConv, 'active'],
    ])
    expect(page.conversations?.[0]?.endedAt).not.toBeNull()
  })

  it('pagina a través del corte entre conversaciones sin perder ni repetir', async () => {
    const first = await thread(A.client, newConv, 'limit=2')
    expect(first.items.map((m) => m.content)).toEqual([
      'Volví: ¿sigue disponible el 406?',
      'Sí, sigue disponible',
    ])
    const second = await thread(A.client, newConv, `limit=2&before=${first.nextBefore}`)
    const third = await thread(A.client, newConv, `limit=2&before=${second.nextBefore}`)
    expect([...third.items, ...second.items].map((m) => m.conversationId)).toEqual([
      oldConv,
      oldConv,
      oldConv,
    ])
    expect(third.nextBefore).toBeNull()
  })

  it('sin `thread` sigue siendo solo la conversación pedida (Leads, compatibilidad)', async () => {
    const res = await A.client.get<MessagePage>(`/v1/conversations/${newConv}/messages`)
    const page = messagePageSchema.parse(res.body.data)
    expect(page.items).toHaveLength(2)
    expect(page.conversations).toBeUndefined()
  })

  it('desde la conversación anterior no se ven las posteriores', async () => {
    const page = await thread(A.client, oldConv)
    expect(page.items.every((m) => m.conversationId === oldConv)).toBe(true)
  })

  it('la búsqueda dentro del chat encuentra lo de la conversación anterior', async () => {
    const res = await A.client.get<{ items: { messageId: string; snippet: string }[] }>(
      `/v1/inbox/${newConv}/search?q=Chapinero`,
    )
    expect(res.status).toBe(200)
    expect(res.body.data.items.map((i) => i.snippet)).toEqual([
      'Hola, busco apartamento en Chapinero',
    ])
  })

  it('otra inmobiliaria recibe el mismo 404', async () => {
    const res = await B.client.get(`/v1/conversations/${newConv}/messages?thread=contact`)
    expect(res.status).toBe(404)
    const item = await B.client.get(`/v1/inbox/${oldConv}`)
    expect(item.status).toBe(404)
  })
})

describe('eliminar y recuperar el chat del contacto', () => {
  it('eliminar quita TODAS sus conversaciones (la anterior no reaparece)', async () => {
    const res = await A.client.del(`/v1/conversations/${newConv}`)
    expect(res.status).toBe(200)
    expect(rowsOf(await list(A.client), leadId)).toHaveLength(0)
    expect((await counts(A.client)).all).toBe(1)
    const deleted = await A.client.get<{ items: DeletedConversation[] }>('/v1/inbox/deleted')
    const mine = deleted.body.data.items.filter((d) => d.leadId === leadId)
    expect(mine.map((d) => d.conversationId)).toEqual([newConv])
  })

  it('recuperar devuelve las dos y el contacto vuelve a salir una vez', async () => {
    const res = await A.client.post<InboxItem>(`/v1/conversations/${newConv}/restore`)
    expect(res.status).toBe(200)
    const rows = rowsOf(await list(A.client), leadId)
    expect(rows.map((r) => r.conversationId)).toEqual([newConv])
    expect((await thread(A.client, newConv)).conversations).toHaveLength(2)
    const [old] = await t.admin<{ status: string; deleted_at: Date | null }[]>`
      select status, deleted_at from public.conversations where id = ${oldConv}`
    expect(old).toMatchObject({ status: 'closed', deleted_at: null })
  })
})
