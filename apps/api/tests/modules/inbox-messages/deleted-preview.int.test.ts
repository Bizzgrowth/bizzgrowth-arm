import type { InboxPage, Message } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { parseEvolutionWebhook } from '../../../src/integrations/whatsapp'
import { applyMessageUpdates } from '../../../src/modules/inbox-messages/updates'
import { cleanupTestData, registerTenant } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'

/*
 * (a) — Lo eliminado se ve eliminado TAMBIÉN en la lista de la Bandeja. Falla de producción
 * Una respuesta del Empleado IA se eliminó «para todos» desde la plataforma y la
 * fila de la conversación siguió mostrando su texto como último mensaje (el trigger del resumen
 * solo ve INSERT). Los tres caminos (CRM, celular del negocio y cliente) deben dejar
 * «Mensaje eliminado» y la burbuja con su vía y quién.
 */

const provider = fakeProvider('evolution')
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let channelA = ''

const evo = (event: string, data: unknown) => parseEvolutionWebhook({ event, data }).updates ?? []

async function aiReply(convId: string, text: string, waId: string) {
  const [row] = await t.admin<{ id: string }[]>`
    insert into public.messages (tenant_id, conversation_id, role, content, whatsapp_message_id,
      channel_id, delivery_status)
    values (${A.tenantId}, ${convId}, 'assistant', ${text}, ${waId}, ${channelA}, 'delivered')
    returning id`
  return row?.id ?? ''
}

async function preview(convId: string): Promise<string | undefined> {
  const page = await A.client.get<InboxPage>('/v1/inbox')
  return page.body.data.items.find((i) => i.conversationId === convId)?.lastMessage?.preview
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock: testClock() })
  A = await registerTenant(t.app, 'Eliminado en la lista')
  channelA = await connectDefaultChannel(t, A.tenantId, 'evolution')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('(a): borrado visible en la lista de la Bandeja', () => {
  it('eliminar para todos desde el CRM una respuesta de la IA: la lista dice «Mensaje eliminado» y la burbuja trae vía y autor', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const text =
      'Claro que sí, el apartamento 101 tiene 2 habitaciones y un precio de 280 millones.'
    const id = await aiReply(convId, text, 'WA-AI-1')
    expect(await preview(convId)).toBe(text)
    const del = await A.client.del<Message>(
      `/v1/conversations/${convId}/messages/${id}?for=everyone`,
    )
    expect(del.status).toBe(200)
    expect(del.body.data).toMatchObject({ deletedBy: 'team', deletedVia: 'crm', content: text })
    expect(await preview(convId)).toBe('Mensaje eliminado')
  })

  it('lo que borra el negocio desde el celular o el cliente también deja «Mensaje eliminado»', async () => {
    const phoneConv = await seedConversation(t, A.tenantId, { channelId: channelA })
    await aiReply(phoneConv.convId, 'Te lo dejo en 270', 'WA-PH-1')
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.edited', {
        key: { id: 'WA-PH-1', fromMe: true, remoteJid: 'x@s.whatsapp.net' },
        type: 'REVOKE',
      }),
    )
    expect(await preview(phoneConv.convId)).toBe('Mensaje eliminado')

    const custConv = await seedConversation(t, A.tenantId, { channelId: channelA })
    await t.admin`update public.messages set whatsapp_message_id = 'WA-CU-1'
      where conversation_id = ${custConv.convId} and role = 'user'`
    await applyMessageUpdates(
      t.deps,
      A.tenantId,
      evo('messages.delete', { id: 'WA-CU-1', fromMe: false, status: 'DELETED' }),
    )
    expect(await preview(custConv.convId)).toBe('Mensaje eliminado')
  })

  it('si el eliminado NO es el último mensaje, la lista conserva el último', async () => {
    const { convId } = await seedConversation(t, A.tenantId, { channelId: channelA })
    const id = await aiReply(convId, 'Primera respuesta', 'WA-AI-2')
    await t.admin`update public.messages set created_at = now() - interval '5 minutes' where id = ${id}`
    await aiReply(convId, 'Segunda respuesta', 'WA-AI-3')
    await A.client.del(`/v1/conversations/${convId}/messages/${id}?for=everyone`)
    expect(await preview(convId)).toBe('Segunda respuesta')
  })
})
