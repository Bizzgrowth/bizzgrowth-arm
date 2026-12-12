import {
  type InboxGroupDetail,
  type InboxGroupList,
  type Message,
  type MessagePage,
  maskPhone,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { watchUnansweredTurns } from '../../../src/jobs/automations'
import { outboxHandlers } from '../../../src/jobs/outbox'
import { applyMessageUpdates } from '../../../src/modules/inbox-messages/updates'
import {
  ANA,
  addMember,
  type CopilotBench,
  copilotBench,
  LAURA,
  STRANGER,
} from '../../support/copilot'
import { type Client, cleanupTestData, type IntApp } from '../../support/int-app'
import { addMember as addUser } from '../users/team.test-helper'

/*
 * GRUPOS de WhatsApp en la Bandeja (COPILOTO-REGLAS E4/X5): los mensajes de los grupos donde
 * está la línea se guardan como un chat de GRUPO (sin lead, sin IA), con el autor de cada uno,
 * multimedia por el camino de la Bandeja (la nota de voz con el transcriptor propio), y se ven en
 * `/v1/inbox/groups`. El copiloto sigue igual y lo suyo también aparece en el grupo. Interruptor
 * por inmobiliaria, RLS (otra inmobiliaria = 404) y paridad de permisos.
 */

/** Grupo SIN copiloto (el que la vía falsa nombra «Equipo de prueba»). */
const PLAIN = '120363000000000001@g.us'
const LID = '210987654321098'

let b: CopilotBench
let agent: Client
let reader: Client
let convId = ''

const groupMsg = (o: Parameters<CopilotBench['msg']>[1] = {}) =>
  b.msg(b.A, { replyTo: PLAIN, ...o })

const leadCount = async (tenantId: string) => {
  const [r] = await b.t.admin<{ n: number }[]>`
    select count(*)::int as n from public.leads where tenant_id = ${tenantId}`
  return r?.n ?? 0
}

async function thread(client: Client, id = convId) {
  const res = await client.get<MessagePage>(`/v1/conversations/${id}/messages?thread=contact`)
  expect(res.status).toBe(200)
  return res.body.data.items
}

const byWa = (items: Message[], wa: string) => items.find((m) => m.whatsappMessageId === wa)

beforeAll(async () => {
  b = await copilotBench()
  // El banco del copiloto los trae apagados: aquí se encienden como lo hace el admin (Configuración).
  for (const tenant of [b.A, b.B]) {
    const on = await tenant.client.patch('/v1/tenant', {
      settings: { inbox: { show_groups: true } },
    })
    expect(on.status).toBe(200)
  }
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  agent = (await addUser(b.t as unknown as IntApp, b.A.client, 'agent', 'Laura Asesora')).client
  reader = (await addUser(b.t as unknown as IntApp, b.A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

describe('guardar los mensajes de un grupo', () => {
  it('un mensaje de un grupo se guarda como chat de GRUPO: sin IA, sin lead y con su autor', async () => {
    const leads = await leadCount(b.A.tenantId)
    const m = groupMsg({ phone: ANA, senderName: 'Ana WhatsApp', text: 'Mañana visito el 406' })
    await b.receive(m)
    expect(b.ai.runs).toHaveLength(0)
    expect(b.copilot.runs).toHaveLength(0)
    expect(await leadCount(b.A.tenantId)).toBe(leads)

    const list = await b.A.client.get<InboxGroupList>('/v1/inbox/groups')
    expect(list.status).toBe(200)
    expect(list.body.data.enabled).toBe(true)
    const item = list.body.data.items.find((i) => i.group.name === 'Equipo de prueba')
    expect(item?.lastMessage?.preview).toBe('Mañana visito el 406')
    expect(item?.lastMessage?.authorName).toBe('Ana WhatsApp')
    expect(item?.unreadCount).toBe(1)
    convId = item?.conversationId ?? ''

    const msg = byWa(await thread(b.A.client), m.messageId)
    expect(msg?.role).toBe('user')
    expect(msg?.groupAuthor).toMatchObject({ name: 'Ana WhatsApp', phone: ANA, line: false })
    // La fila del cliente no existe para un grupo (un grupo no es un cliente).
    expect((await b.A.client.get(`/v1/inbox/${convId}`)).status).toBe(404)
  })

  it('El vigilante de respuestas no reintenta ni escala un grupo', async () => {
    const [last] = await b.t.admin<{ at: Date }[]>`
      select max(created_at) as at from public.messages where conversation_id = ${convId}`
    const before = b.clock.now()
    b.clock.set(new Date((last?.at ?? new Date()).getTime() + 5 * 60_000))
    try {
      expect(await watchUnansweredTurns(b.t.deps)).toEqual({ retried: 0, alerted: 0 })
    } finally {
      b.clock.set(before)
    }
    expect(b.ai.runs).toHaveLength(0)
    const esc = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.escalations where conversation_id = ${convId}`
    expect(esc[0]?.n).toBe(0)
  })

  it('el autor se reconoce por LID y una persona del copiloto sale con su nombre (admin)', async () => {
    const byLid = groupMsg({ phone: null, lid: LID, senderName: 'Pedro', text: 'Yo voy' })
    const byMember = groupMsg({ phone: LAURA, senderName: 'Dayi', text: 'Perfecto' })
    await b.receive(byLid)
    await b.receive(byMember)
    const items = await thread(b.A.client)
    expect(byWa(items, byLid.messageId)?.groupAuthor).toMatchObject({ name: 'Pedro', phone: null })
    expect(byWa(items, byMember.messageId)?.groupAuthor).toMatchObject({
      name: 'Laura',
      team: 'member',
    })
    // El asesor no ve la lista del copiloto (solo admin): ve el nombre de WhatsApp.
    expect(byWa(await thread(agent), byMember.messageId)?.groupAuthor?.name).toBe('Dayi')
  })

  it('foto sin IA y nota de voz con el transcriptor PROPIO (sin costo)', async () => {
    const media = b.ai.media.length
    const photo = groupMsg({
      type: 'image',
      text: 'La fachada',
      mediaRef: { id: `IMG-${Date.now()}`, mimeType: 'image/jpeg', caption: 'La fachada' },
    })
    const voice = groupMsg({
      type: 'audio',
      text: '',
      mediaRef: { id: `AUD-${Date.now()}`, mimeType: 'audio/ogg; codecs=opus', voice: true },
    })
    await b.receive(photo)
    await b.receive(voice)
    const calls = b.ai.media.slice(media)
    expect(calls.map((c) => c.kind)).toEqual(['audio'])
    expect(calls[0]).toMatchObject({ transcriber: 'own_only' })
    const items = await thread(b.A.client)
    expect(byWa(items, photo.messageId)?.kind).toBe('image')
    expect(byWa(items, photo.messageId)?.media?.aiSummary ?? null).toBeNull()
    expect(byWa(items, voice.messageId)?.kind).toBe('voice')
    expect(byWa(items, voice.messageId)?.media?.transcript).toBe('audio transcrito')
  })

  it('las reacciones de cada participante quedan aparte, con su nombre', async () => {
    const m = groupMsg({ phone: ANA, senderName: 'Ana WhatsApp', text: 'Reaccionen' })
    await b.receive(m)
    const react = (participant: string, name: string, emoji: string) => ({
      kind: 'reaction' as const,
      id: m.messageId,
      emoji,
      fromMe: false,
      participant,
      participantName: name,
    })
    await applyMessageUpdates(b.t.deps, b.A.tenantId, [
      react(`${LAURA.slice(1)}@s.whatsapp.net`, 'Dayi', '👍'),
      react(`${LID}@lid`, 'Pedro', '❤️'),
    ])
    const reactions = byWa(await thread(b.A.client), m.messageId)?.reactions ?? []
    expect(reactions.map((r) => [r.emoji, r.name])).toEqual([
      ['👍', 'Dayi'],
      ['❤️', 'Pedro'],
    ])
  })
})

describe('responder desde la Bandeja y marcar leído', () => {
  it('el asesor responde citando: sale por la línea al grupo y queda con su nombre', async () => {
    const quoted = groupMsg({ phone: ANA, senderName: 'Ana WhatsApp', text: '¿Quién va?' })
    await b.receive(quoted)
    const q = byWa(await thread(agent), quoted.messageId)
    const res = await agent.post<Message>(`/v1/conversations/${convId}/messages`, {
      content: 'Voy yo',
      replyToId: q?.id,
    })
    expect(res.status).toBe(201)
    await outboxHandlers['message.outbound_requested'](b.t.deps, b.A.tenantId, {
      conversationId: convId,
      messageId: res.body.data.id,
    })
    const sent = b.provider.sent.filter((s) => s.kind === 'text' && s.to === PLAIN).at(-1)
    expect(sent?.text).toBe('Voy yo')
    expect(sent?.opts?.replyTo).toMatchObject({
      id: quoted.messageId,
      participant: `${ANA.slice(1)}@s.whatsapp.net`,
    })
    const mine = (await thread(agent)).find((m) => m.id === res.body.data.id)
    expect(mine).toMatchObject({ role: 'assistant', deliveryStatus: 'sent' })
    expect(mine?.groupAuthor).toMatchObject({ line: true, name: 'Laura Asesora', team: 'user' })
    // El eco del celular (mismo id) no se guarda dos veces.
    const before = (await thread(agent)).length
    await b.receive(
      groupMsg({ fromMe: true, text: 'Voy yo', messageId: mine?.whatsappMessageId ?? '' }),
    )
    expect((await thread(agent)).length).toBe(before)
  })

  it('lo que la línea escribe desde el celular también se ve', async () => {
    const own = groupMsg({ fromMe: true, text: 'Aviso: reunión a las 3' })
    await b.receive(own)
    expect(byWa(await thread(b.A.client), own.messageId)).toMatchObject({
      role: 'assistant',
      groupAuthor: { line: true },
    })
  })

  it('marcar leído es personal y deja el grupo sin pendientes', async () => {
    const read = await agent.post(`/v1/inbox/groups/${convId}/read`)
    expect(read.status).toBe(200)
    const mine = await agent.get<InboxGroupList>('/v1/inbox/groups?unread=true')
    expect(mine.body.data.items.some((i) => i.conversationId === convId)).toBe(false)
    const admin = await b.A.client.get<InboxGroupList>('/v1/inbox/groups?unread=true')
    expect(admin.body.data.items.some((i) => i.conversationId === convId)).toBe(true)
  })

  it('el panel del grupo lista los participantes conocidos (sin la línea)', async () => {
    const res = await b.A.client.get<InboxGroupDetail>(`/v1/inbox/groups/${convId}`)
    expect(res.status).toBe(200)
    const names = res.body.data.participants.map((p) => p.name)
    expect(names).toEqual(expect.arrayContaining(['Ana WhatsApp', 'Pedro', 'Laura']))
    expect(res.body.data.participants.every((p) => p.messages > 0)).toBe(true)
    expect(res.body.data.copilotChat).toBeNull()
  })
})

describe('permisos y aislamiento', () => {
  it('solo lectura ve el grupo con los celulares enmascarados y no puede responder', async () => {
    const res = await reader.get<InboxGroupDetail>(`/v1/inbox/groups/${convId}`)
    expect(res.status).toBe(200)
    const ana = res.body.data.participants.find((p) => p.name === 'Ana WhatsApp')
    expect(ana?.phone).toBe(maskPhone(ANA))
    const msgs = await thread(reader)
    const fromAna = msgs.find((m) => m.groupAuthor?.name === 'Ana WhatsApp')
    expect(fromAna?.groupAuthor?.phone).toBe(maskPhone(ANA))
    const send = await reader.post(`/v1/conversations/${convId}/messages`, { content: 'hola' })
    expect(send.status).toBe(403)
  })

  it('otra inmobiliaria no ve el grupo (mismo 404 que lo inexistente)', async () => {
    const other = b.B.client
    expect((await other.get(`/v1/inbox/groups/${convId}`)).status).toBe(404)
    expect((await other.get(`/v1/conversations/${convId}/messages`)).status).toBe(404)
    expect(
      (await other.post(`/v1/conversations/${convId}/messages`, { content: 'x' })).status,
    ).toBe(404)
    const list = await other.get<InboxGroupList>('/v1/inbox/groups')
    expect(list.body.data.items.some((i) => i.conversationId === convId)).toBe(false)
  })

  it('lo que es de clientes (pausar IA, reaccionar por el proveedor) no aplica a un grupo', async () => {
    expect(
      (await b.A.client.post(`/v1/conversations/${convId}/bot/pause`, { reason: 'manual' })).status,
    ).toBe(404)
    const [m] = await thread(b.A.client)
    const react = await b.A.client.put(`/v1/conversations/${convId}/messages/${m?.id}/reaction`, {
      emoji: '👍',
    })
    expect(react.status).toBe(422)
  })
})

describe('interruptor «Mostrar grupos en la Bandeja»', () => {
  it('apagado: no se guarda nada nuevo, la lista llega vacía y el grupo es 404', async () => {
    const off = await b.A.client.patch('/v1/tenant', {
      settings: { inbox: { show_groups: false } },
    })
    expect(off.status).toBe(200)
    // El asesor no lo puede cambiar (lo configura quien administra la Bandeja).
    const agentTry = await agent.patch('/v1/tenant', { settings: { inbox: { show_groups: true } } })
    expect(agentTry.status).toBe(403)
    const before = (await thread(b.A.client)).length
    await b.receive(groupMsg({ phone: STRANGER, text: 'No debería guardarse' }))
    const list = await b.A.client.get<InboxGroupList>('/v1/inbox/groups')
    expect(list.body.data).toEqual({ enabled: false, items: [] })
    expect((await b.A.client.get(`/v1/inbox/groups/${convId}`)).status).toBe(404)
    await b.A.client.patch('/v1/tenant', { settings: { inbox: { show_groups: true } } })
    expect((await thread(b.A.client)).length).toBe(before)
  })
})

describe('el copiloto sigue igual y lo suyo aparece en el grupo', () => {
  it('mención al copiloto: responde, y el pedido y su respuesta se ven en el grupo con su marca', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'El 406 está disponible' })
    const ask = b.mention(b.A, '¿está libre el 406?')
    await b.receive(ask)
    expect(b.copilot.runs).toHaveLength(1)
    expect(b.ai.runs).toHaveLength(0)
    const [out] = await b.t.admin<{ provider_message_id: string }[]>`
      select provider_message_id from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' order by created_at desc limit 1`
    // Eco de la respuesta del copiloto (Evolution avisa lo que envía la línea).
    await b.receive(
      b.msg(b.A, {
        fromMe: true,
        text: 'El 406 está disponible',
        messageId: out?.provider_message_id ?? '',
      }),
    )

    const list = await b.A.client.get<InboxGroupList>('/v1/inbox/groups')
    const item = list.body.data.items.find((i) => i.copilot)
    expect(item).toBeTruthy()
    const items = await thread(b.A.client, item?.conversationId)
    expect(byWa(items, ask.messageId)?.copilot).toMatchObject({
      direction: 'in',
      status: 'handled',
      chat: b.A.group,
    })
    expect(byWa(items, out?.provider_message_id ?? '')?.copilot).toMatchObject({ direction: 'out' })
    const detail = await b.A.client.get<InboxGroupDetail>(
      `/v1/inbox/groups/${item?.conversationId}`,
    )
    expect(detail.body.data.copilotChat).toBe(b.A.group)
    // El asesor ve los mensajes, pero no la marca ni el enlace del copiloto (solo admin).
    const forAgent = await thread(agent, item?.conversationId)
    expect(byWa(forAgent, ask.messageId)?.copilot ?? null).toBeNull()
    const agentDetail = await agent.get<InboxGroupDetail>(
      `/v1/inbox/groups/${item?.conversationId}`,
    )
    expect(agentDetail.body.data.copilotChat).toBeNull()
    expect(agentDetail.body.data.item.copilot).toBe(false)
  })

  it('en el grupo del copiloto, lo de alguien no autorizado se ve en la Bandeja y el copiloto lo ignora', async () => {
    const runs = b.copilot.runs.length
    const photo = b.msg(b.A, {
      phone: STRANGER,
      senderName: 'Desconocido',
      type: 'image',
      text: '',
      mediaRef: { id: `IMG-X-${Date.now()}`, mimeType: 'image/jpeg' },
    })
    await b.receive(photo)
    expect(b.copilot.runs).toHaveLength(runs)
    const [kept] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and provider_message_id = ${photo.messageId}`
    expect(kept?.n).toBe(0)
    const list = await b.A.client.get<InboxGroupList>('/v1/inbox/groups')
    const item = list.body.data.items.find((i) => i.copilot)
    const shown = byWa(await thread(b.A.client, item?.conversationId), photo.messageId)
    expect(shown).toMatchObject({ kind: 'image', groupAuthor: { name: 'Desconocido' } })
    expect(shown?.copilot ?? null).toBeNull()
  })
})
