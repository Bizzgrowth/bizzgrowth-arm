import type { Message, MessageRevision } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { parseEvolutionWebhook } from '../../../src/integrations/whatsapp'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { applyMessageUpdates } from '../../../src/modules/inbox-messages/updates'
import { loadTurnMemory, searchLeadHistory } from '../../../src/modules/messaging/memory'
import { botCtx } from '../../../src/modules/messaging/store'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'
import { addMember } from '../users/team.test-helper'

/*
 * trazabilidad completa (decisión del usuario): nada se pierde.
 *  - El cliente borra → sigue visible para TODO el equipo con «Eliminado por el cliente».
 *  - Un asesor borra desde el celular (`fromMe`) → sigue visible con «Eliminado desde el celular»;
 *    solo sale del hilo si alguien lo oculta también en el CRM.
 *  - «Eliminar para todos» desde el CRM → llama al proveedor y queda «por <asesor>» con el
 *    contenido; su eco del webhook no se registra dos veces.
 *  - Ediciones del cliente, del celular y del CRM → revisión con vía, autor y hora para el equipo.
 *  - Configuración › Bandeja limita quién ve lo eliminado y quién oculta (paridad API).
 *  - La IA recibe el historial marcado.
 */

const provider = fakeProvider('evolution')
const clock = testClock()
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let readOnly: Client
let channelA = ''

async function flush() {
  clock.set(new Date(Date.now() + 60_000))
  await dispatchOutbox(t.deps)
}

async function sent(client: Client, convId: string, content: string): Promise<Message> {
  const res = await client.post<Message>(`/v1/conversations/${convId}/messages`, { content })
  expect(res.status).toBe(201)
  await flush()
  const [row] = await t.admin<{ whatsapp_message_id: string }[]>`
    select whatsapp_message_id from public.messages where id = ${res.body.data.id}`
  return { ...res.body.data, whatsappMessageId: row?.whatsapp_message_id ?? null }
}

async function inbound(convId: string, content: string, waId: string): Promise<string> {
  const [row] = await t.admin<{ id: string }[]>`
    insert into public.messages (tenant_id, conversation_id, role, content, whatsapp_message_id, channel_id)
    values (${A.tenantId}, ${convId}, 'user', ${content}, ${waId}, ${channelA}) returning id`
  return row?.id ?? ''
}

async function view(client: Client, convId: string, id: string): Promise<Message | undefined> {
  const res = await client.get<{ items: Message[] }>(`/v1/conversations/${convId}/messages`)
  expect(res.status).toBe(200)
  return res.body.data.items.find((m) => m.id === id)
}

const evo = (event: string, data: unknown) => parseEvolutionWebhook({ event, data }).updates ?? []

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  A = await registerTenant(t.app, 'Trazabilidad A')
  B = await registerTenant(t.app, 'Trazabilidad B')
  const app = t as unknown as IntApp
  agent = (await addMember(app, A.client, 'agent', 'Ana Asesora')).client
  readOnly = (await addMember(app, A.client, 'read_only', 'Rita Lectura')).client
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => provider.clear())

describe('borrados: nada se pierde', () => {
  it('el cliente borra (también multimedia): todo el equipo sigue viendo el contenido con su etiqueta', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const id = await inbound(convId, 'Mi presupuesto es 300', 'WA-C-DEL')
    await t.admin`update public.messages set kind = 'image', media = ${t.admin.json({
      url: `/media/${A.tenantId}/whatsapp/foto.jpg`,
      mime: 'image/jpeg',
      size: 10,
      name: null,
      width: 10,
      height: 10,
      durationMs: null,
      previewUrl: null,
      thumbUrl: null,
      posterUrl: null,
      playUrl: null,
      waveform: null,
      animated: false,
      voice: false,
      caption: 'Mi presupuesto es 300',
      transcript: null,
      status: 'ready',
    })} where id = ${id}`
    // Evolution 2.3.7: el borrado llega como MESSAGES_EDITED (protocolMessage REVOKE) y como
    // MESSAGES_DELETE; los dos juntos dejan UNA revisión.
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.edited', { key: { id: 'WA-C-DEL', fromMe: true }, type: 'REVOKE' }),
    )
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.delete', { id: 'WA-C-DEL', fromMe: false, status: 'DELETED' }),
    )
    for (const client of [agent, readOnly]) {
      const m = await view(client, convId, id)
      expect(m).toMatchObject({
        content: 'Mi presupuesto es 300',
        deletedVia: 'customer',
        deletedBy: 'customer',
      })
      expect(m?.media?.url).toContain('foto.jpg')
      expect(m?.contentWithheld).toBeFalsy()
      expect(m?.revisions).toEqual([
        expect.objectContaining({ action: 'delete', by: 'customer', via: 'customer' }),
      ])
    }
  })

  it('un asesor borra desde el celular: queda «desde el celular»; ocultarlo en el CRM deja la marca y el admin lo restaura', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const m = await sent(agent, convId, 'Precio especial: 280 millones')
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.edited', {
        key: { id: m.whatsappMessageId, fromMe: true, remoteJid: 'x@s.whatsapp.net' },
        type: 'REVOKE',
      }),
    )
    let v = await view(agent, convId, m.id)
    expect(v).toMatchObject({ content: 'Precio especial: 280 millones', deletedVia: 'phone' })
    expect(v?.revisions?.[0]).toMatchObject({ action: 'delete', by: 'team', via: 'phone' })
    const hide = await agent.del<Message>(`/v1/conversations/${convId}/messages/${m.id}?for=me`)
    expect(hide.status).toBe(200)
    v = await view(readOnly, convId, m.id)
    expect(v).toMatchObject({
      hiddenByName: 'Ana Asesora',
      content: 'Precio especial: 280 millones',
    })
    expect(v?.hiddenAt).toBeTruthy()
    expect((await agent.post(`/v1/conversations/${convId}/messages/${m.id}/restore`)).status).toBe(
      403,
    )
    const restored = await A.client.post<Message>(
      `/v1/conversations/${convId}/messages/${m.id}/restore`,
    )
    expect(restored.body.data.hiddenAt).toBeNull()
  })

  it('«eliminar para todos» desde el CRM: llama al proveedor, queda «por <asesor>» con el contenido y el eco no duplica', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const m = await sent(agent, convId, 'Dirección: Calle 1 # 2-3')
    provider.clear()
    const del = await agent.del<Message>(
      `/v1/conversations/${convId}/messages/${m.id}?for=everyone`,
    )
    expect(del.status).toBe(200)
    expect(provider.sent.find((s) => s.kind === 'delete')?.target).toBe(m.whatsappMessageId)
    expect(del.body.data).toMatchObject({
      content: 'Dirección: Calle 1 # 2-3',
      deletedVia: 'crm',
      deletedByName: 'Ana Asesora',
    })
    // Eco de Evolution (MESSAGES_DELETE de lo que hizo la API): no crea otra revisión.
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.delete', { id: m.whatsappMessageId, fromMe: true, status: 'DELETED' }),
    )
    const v = await view(readOnly, convId, m.id)
    expect(v?.revisions).toHaveLength(1)
    expect(v?.revisions?.[0]).toMatchObject({ via: 'crm', userName: 'Ana Asesora' })
    const [audit] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where entity_id = ${m.id} and action = 'message.deleted_for_everyone'`
    expect(audit?.n).toBe(1)
  })

  it('el eco que llega MIENTRAS el CRM habla con el proveedor no se registra como «desde el celular»', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const m = await sent(agent, convId, 'Hola de nuevo')
    await t.admin`update public.messages set pending_action = 'delete', pending_action_at = now()
      where id = ${m.id}`
    const applied = await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.delete', { id: m.whatsappMessageId, fromMe: true }),
      new Date(),
    )
    expect(applied).toBe(0)
    const [row] = await t.admin<{ deleted_at: Date | null }[]>`
      select deleted_at from public.messages where id = ${m.id}`
    expect(row?.deleted_at).toBeNull()
  })
})

describe('ediciones de los tres orígenes', () => {
  it('cliente, celular y CRM: «Editado» con el historial (versión, autor, vía) para todo el equipo', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const c = await inbound(convId, 'Busco de 3 habitaciones', 'WA-C-EDIT')
    // Cliente (2.3.7: el protocolMessage tal cual en MESSAGES_EDITED).
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.edited', {
        key: { id: 'WA-C-EDIT', fromMe: false },
        type: 'MESSAGE_EDIT',
        editedMessage: { conversation: 'Busco de 2 habitaciones' },
      }),
    )
    const vc = await view(readOnly, convId, c)
    expect(vc).toMatchObject({ content: 'Busco de 2 habitaciones' })
    expect(vc?.editedAt).toBeTruthy()
    expect(vc?.revisions).toEqual([
      expect.objectContaining({
        content: 'Busco de 3 habitaciones',
        by: 'customer',
        via: 'customer',
      }),
    ])
    // Celular: un mensaje del equipo editado desde la app de WhatsApp.
    const p = await sent(agent, convId, 'La visita es a las 3')
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.edited', {
        key: { id: p.whatsappMessageId, fromMe: true },
        type: 14,
        editedMessage: { extendedTextMessage: { text: 'La visita es a las 4' } },
      }),
    )
    const vp = await view(agent, convId, p.id)
    expect(vp?.content).toBe('La visita es a las 4')
    expect(vp?.revisions?.[0]).toMatchObject({ by: 'team', via: 'phone', userId: null })
    // CRM: se envía al proveedor (dentro de los 15 min) y guarda la revisión con el nombre.
    provider.clear()
    const e = await agent.patch<Message>(`/v1/conversations/${convId}/messages/${p.id}`, {
      content: 'La visita es a las 5',
    })
    expect(e.status).toBe(200)
    expect(provider.sent.find((s) => s.kind === 'edit')).toMatchObject({
      target: p.whatsappMessageId,
      text: 'La visita es a las 5',
    })
    // Eco del CRM: mismo texto, no duplica.
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.edited', {
        key: { id: p.whatsappMessageId, fromMe: true },
        type: 14,
        editedMessage: { conversation: 'La visita es a las 5' },
      }),
    )
    const revs = await readOnly.get<{ items: MessageRevision[] }>(
      `/v1/conversations/${convId}/messages/${p.id}/revisions`,
    )
    expect(revs.status).toBe(200)
    expect(revs.body.data.items.map((r) => [r.content, r.via, r.userName ?? null])).toEqual([
      ['La visita es a las 3', 'phone', null],
      ['La visita es a las 4', 'crm', 'Ana Asesora'],
    ])
  })
})

describe('Configuración › Bandeja y paridad', () => {
  it('«quién ve lo eliminado» = administradores: el asesor recibe la marca sin contenido (lista e historial)', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const id = await inbound(convId, 'Mi cédula es 1020304050', 'WA-C-PRIV')
    await applyMessageUpdates(t.deps, A.tenantId, evo('messages.delete', { id: 'WA-C-PRIV' }))
    const set = await A.client.patch('/v1/tenant', {
      settings: { inbox: { deleted_content_visibility: 'admins', hide_for_me: 'admins' } },
    })
    expect(set.status).toBe(200)
    try {
      const v = await view(agent, convId, id)
      expect(v).toMatchObject({ content: '', contentWithheld: true, deletedVia: 'customer' })
      expect(JSON.stringify(v)).not.toContain('1020304050')
      const revs = await agent.get<{ items: MessageRevision[] }>(
        `/v1/conversations/${convId}/messages/${id}/revisions`,
      )
      expect(JSON.stringify(revs.body.data)).not.toContain('1020304050')
      expect((await view(A.client, convId, id))?.content).toBe('Mi cédula es 1020304050')
      // Ocultar: solo administradores.
      const hide = await agent.del(`/v1/conversations/${convId}/messages/${id}?for=me`)
      expect(hide.status).toBe(403)
      expect((await readOnly.del(`/v1/conversations/${convId}/messages/${id}?for=me`)).status).toBe(
        403,
      )
    } finally {
      await A.client.patch('/v1/tenant', {
        settings: { inbox: { deleted_content_visibility: 'team', hide_for_me: 'team' } },
      })
    }
  })

  it('otra inmobiliaria: el mismo 404 en historial, reintento y «escribiendo…»', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const id = await inbound(convId, 'hola', 'WA-C-FOREIGN')
    const rev = await B.client.get(`/v1/conversations/${convId}/messages/${id}/revisions`)
    const missing = await B.client.get(
      `/v1/conversations/${convId}/messages/00000000-0000-4000-8000-000000000000/revisions`,
    )
    expect(rev.status).toBe(404)
    expect(rev.body).toEqual(missing.body)
    expect((await B.client.post(`/v1/conversations/${convId}/messages/${id}/retry`)).status).toBe(
      404,
    )
    expect((await B.client.post(`/v1/conversations/${convId}/typing`)).status).toBe(404)
  })
})

describe('lo que ve la IA', () => {
  it('el historial de la IA lleva las marcas de borrado y edición (ventana y búsqueda)', async () => {
    const { convId, leadId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const del = await inbound(convId, 'Mi número de cuenta es 999', 'WA-AI-DEL')
    const ed = await inbound(convId, 'Quiero el de 3 habitaciones', 'WA-AI-EDIT')
    await applyMessageUpdates(t.deps, A.tenantId, [
      { kind: 'delete', id: 'WA-AI-DEL', fromMe: false },
      { kind: 'edit', id: 'WA-AI-EDIT', text: 'Quiero el de 2 habitaciones', fromMe: false },
    ])
    const last = await inbound(convId, 'gracias', 'WA-AI-LAST')
    const mem = await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      loadTurnMemory(tx, A.tenantId, leadId, { ids: [last], lastId: last }),
    )
    const byId = new Map(mem.window.map((m) => [m.id, m.content]))
    expect(byId.get(del)).toBe(
      '[el cliente borró este mensaje; decía: "Mi número de cuenta es 999"]',
    )
    expect(byId.get(ed)).toBe(
      'Quiero el de 2 habitaciones [editado; antes decía: "Quiero el de 3 habitaciones"]',
    )
    const found = await t.deps.data.withTenant(botCtx(A.tenantId), (tx) =>
      searchLeadHistory(
        tx,
        { tenantId: A.tenantId, leadId },
        { query: 'habitaciones', page: 1, pageSize: 5, timezone: 'America/Bogota' },
      ),
    )
    expect(found.messages[0]?.content).toContain('[editado; antes decía:')
  })
})
