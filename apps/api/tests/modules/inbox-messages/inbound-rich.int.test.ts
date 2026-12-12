import { type Message, type MessagePage, messagePageSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES, MEDIA_JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { type InboundMessage, parseEvolutionWebhook } from '../../../src/integrations/whatsapp'
import { applyMessageUpdates } from '../../../src/modules/inbox-messages/updates'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, type IntApp, registerTenant } from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * Bandeja: cada tipo entrante deja en el mensaje lo que la burbuja necesita (tipo,
 * multimedia privada con su estado, ubicación, contactos, cita), la multimedia se encola para el
 * servicio `media`, las URL salen firmadas solo para quien puede verlas (paridad) y los cambios
 * del proveedor (entrega/lectura, edición, borrado, reacción) se reflejan sin cruzar tenants.
 */

const CLIENT = '+573004445566'
const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: { tenantId: string; channelId: string; client: Client }
let B: { tenantId: string; channelId: string; client: Client }
let readOnly: Client
let agent: Client
let seq = 0

const OGG = new Uint8Array([...Buffer.from('OggS'), 0, 2, ...new Array(40).fill(0)])
const HEIC = new Uint8Array([
  0,
  0,
  0,
  24,
  ...Buffer.from('ftypheic'),
  0,
  0,
  0,
  0,
  ...Buffer.from('mif1heic'),
  0,
  0,
])
const PDF = new Uint8Array([...Buffer.from('%PDF-1.7\n'), 1, 2, 3])
const WEBP = new Uint8Array([
  ...Buffer.from('RIFF'),
  30,
  0,
  0,
  0,
  ...Buffer.from('WEBPVP8 '),
  ...new Array(20).fill(0),
])

function msg(over: Partial<InboundMessage> = {}): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `IN-${seq}-${Date.now()}`,
    type: 'text',
    text: '',
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente Rico',
    timestamp: new Date(),
    ...over,
  }
}

async function receive(m: InboundMessage, bytes?: Uint8Array) {
  if (bytes) {
    provider.provider.downloadMedia = async (ref) => ({
      data: bytes,
      mimeType: ref.mimeType ?? 'application/octet-stream',
    })
  }
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

async function lastMessages(client: Client, extra = ''): Promise<Message[]> {
  const [conv] = await t.admin<{ id: string }[]>`
    select c.id from public.conversations c join public.leads l on l.id = c.lead_id
    where l.tenant_id = ${A.tenantId} and l.phone = ${CLIENT}`
  const res = await client.get<MessagePage>(
    `/v1/conversations/${conv?.id}/messages?limit=50${extra}`,
  )
  expect(res.status).toBe(200)
  return messagePageSchema.parse(res.body.data).items
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  A = { ...a, channelId: await connectDefaultChannel(t, a.tenantId) }
  B = { ...b, channelId: await connectDefaultChannel(t, b.tenantId) }
  readOnly = (await addMember(t as unknown as IntApp, A.client, 'read_only')).client
  agent = (await addMember(t as unknown as IntApp, A.client, 'agent')).client
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  t.queue.clear()
})

describe('mensajes entrantes ricos', () => {
  it('foto HEIC: original privado, `processing` y trabajo `media-message`; URL firmada solo para el tenant', async () => {
    await receive(
      msg({ type: 'image', mediaRef: { id: 'x', mimeType: 'image/heic', caption: 'La sala' } }),
      HEIC,
    )
    const jobs = t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.message)
    expect(jobs).toHaveLength(1)
    const items = await lastMessages(A.client)
    const photo = items.at(-1)
    expect(photo).toMatchObject({ kind: 'image' })
    expect(photo?.media).toMatchObject({
      mime: 'image/heic',
      status: 'processing',
      caption: 'La sala',
    })
    // La URL sale firmada (privada) y sirve con la firma; sin ella, 404.
    expect(photo?.media?.url).toMatch(/\/media\/.+\/whatsapp\/.+\.heic\?exp=\d+&sig=/)
    const signed = await t.app.request(photo?.media?.url ?? '')
    expect(signed.status).toBe(200)
    expect(signed.headers.get('x-content-type-options')).toBe('nosniff')
    const bare = await t.app.request((photo?.media?.url ?? '').split('?')[0] ?? '')
    expect(bare.status).toBe(404)
    // Solo lectura también la ve (conversations:read); otra inmobiliaria no puede ni pedirla.
    const ro = (await lastMessages(readOnly)).at(-1)
    expect(ro?.media?.url).toContain('sig=')
    const other = await B.client.get(`/v1/conversations/${photo?.conversationId}/messages`)
    expect(other.status).toBe(404)
    const unsigned = (photo?.media?.url ?? '').split('?')[0] ?? ''
    const crossTenant = await t.app.request(unsigned, { headers: { Cookie: B.client.cookie } })
    expect(crossTenant.status).toBe(404)
  })

  it('nota de voz, video, documento y sticker: tipo, transcripción, nombre y estado', async () => {
    await receive(
      msg({
        type: 'audio',
        mediaRef: { id: 'a', mimeType: 'audio/ogg; codecs=opus', voice: true },
      }),
      OGG,
    )
    await receive(
      msg({ type: 'video', mediaRef: { id: 'v', mimeType: 'video/mp4' } }),
      new Uint8Array([0, 0, 0, 20, ...Buffer.from('ftypisom'), 0, 0]),
    )
    await receive(
      msg({
        type: 'document',
        mediaRef: { id: 'd', mimeType: 'application/pdf', filename: '../../Contrato <final>.pdf' },
      }),
      PDF,
    )
    await receive(msg({ type: 'sticker', mediaRef: { id: 's', mimeType: 'image/webp' } }), WEBP)
    // El video recibe la respuesta automática «no puedo ver videos»: solo los del cliente.
    const items = (await lastMessages(agent)).filter((m) => m.role === 'user').slice(-4)
    expect(items.map((m) => m.kind)).toEqual(['voice', 'video', 'document', 'sticker'])
    expect(items[0]?.media).toMatchObject({ voice: true, status: 'processing' })
    expect(items[0]?.media?.transcript).toBeTruthy()
    expect(items[1]?.media?.status).toBe('processing')
    expect(items[2]?.media).toMatchObject({ status: 'ready', mime: 'application/pdf' })
    expect(items[2]?.media?.name).not.toContain('/')
    // Se muestra como TEXTO (React lo escapa): basta con quitar la ruta.
    expect(items[2]?.media?.name).toBe('Contrato <final>.pdf')
    expect(items[3]?.media?.mime).toBe('image/webp')
    // El documento no necesita procesamiento; voz, video y sticker sí.
    expect(t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.message)).toHaveLength(3)
  })

  it('ubicación con nombre, contacto (vCard) y respuesta citada', async () => {
    await t.admin`update public.messages set whatsapp_message_id = 'WA-CITADO'
      where id = (select m.id from public.messages m join public.conversations c on c.id = m.conversation_id
        join public.leads l on l.id = c.lead_id where l.tenant_id = ${A.tenantId} and l.phone = ${CLIENT}
        order by m.created_at limit 1)`
    await receive(
      msg({
        type: 'location',
        location: { latitude: 4.92, longitude: -74.03 },
        locationName: 'Edificio Mirador del Parque',
        locationAddress: 'Chía',
      }),
    )
    await receive(
      msg({
        type: 'text',
        text: '[El usuario compartió el contacto de: Ana]',
        contacts: [{ name: 'Ana', phones: ['+573001234567'], organization: null }],
      }),
    )
    await receive(
      msg({ type: 'text', text: 'Sí, esa', quotedId: 'WA-CITADO', quotedText: 'La sala' }),
    )
    const items = (await lastMessages(A.client)).slice(-3)
    expect(items[0]).toMatchObject({
      kind: 'location',
      location: { name: 'Edificio Mirador del Parque', address: 'Chía' },
    })
    expect(items[1]).toMatchObject({
      kind: 'contact',
      contacts: [{ name: 'Ana', phones: ['+573001234567'] }],
    })
    expect(items[2]?.quoted?.id).toBeTruthy()
    expect(items[2]?.quoted?.fromCustomer).toBe(true)
  })
})

describe('cambios del proveedor (Evolution)', () => {
  async function outbound(text: string, waId: string) {
    const [conv] = await t.admin<{ id: string }[]>`
      select c.id from public.conversations c join public.leads l on l.id = c.lead_id
      where l.tenant_id = ${A.tenantId} and l.phone = ${CLIENT}`
    const [row] = await t.admin<{ id: string }[]>`
      insert into public.messages (tenant_id, conversation_id, role, content, whatsapp_message_id, delivery_status)
      values (${A.tenantId}, ${conv?.id ?? ''}, 'assistant', ${text}, ${waId}, 'sent') returning id`
    return row?.id ?? ''
  }

  it('✓✓ y leído (sin retroceder), reacción del cliente y de otra inmobiliaria no aplica', async () => {
    const id = await outbound('Te envío la ficha', 'WA-OUT-1')
    const read = parseEvolutionWebhook({
      event: 'messages.update',
      data: { keyId: 'WA-OUT-1', status: 'READ' },
    })
    const delivered = parseEvolutionWebhook({
      event: 'messages.update',
      data: { keyId: 'WA-OUT-1', status: 'DELIVERY_ACK' },
    })
    await applyMessageUpdates(t.deps, A.tenantId, read.updates ?? [])
    await applyMessageUpdates(t.deps, A.tenantId, delivered.updates ?? [])
    // Otra inmobiliaria con el mismo id del proveedor: no toca nada de A.
    await applyMessageUpdates(t.deps, B.tenantId, [
      { kind: 'status', id: 'WA-OUT-1', status: 'failed' },
    ])
    const react = parseEvolutionWebhook({
      event: 'messages.upsert',
      data: {
        key: { remoteJid: `${CLIENT.slice(1)}@s.whatsapp.net`, fromMe: false, id: 'R-1' },
        message: { reactionMessage: { key: { id: 'WA-OUT-1' }, text: '❤️' } },
      },
    })
    expect(react.messages).toHaveLength(0)
    await applyMessageUpdates(t.deps, A.tenantId, react.updates ?? [])
    const m = (await lastMessages(A.client)).find((x) => x.id === id)
    expect(m?.deliveryStatus).toBe('read')
    expect(m?.reactions).toEqual([expect.objectContaining({ emoji: '❤️', by: 'customer' })])
  })

  it('el cliente edita y borra: se refleja y el equipo conserva el contenido y el historial ', async () => {
    await receive(msg({ type: 'text', text: 'Mi presupuesto es 300', messageId: 'WA-IN-EDIT' }))
    const edit = parseEvolutionWebhook({
      event: 'messages.upsert',
      data: {
        key: { remoteJid: `${CLIENT.slice(1)}@s.whatsapp.net`, fromMe: false, id: 'P-1' },
        message: {
          protocolMessage: {
            type: 14,
            key: { id: 'WA-IN-EDIT', fromMe: false },
            editedMessage: { conversation: 'Mi presupuesto es 350' },
          },
        },
      },
    })
    await applyMessageUpdates(t.deps, A.tenantId, edit.updates ?? [])
    let m = (await lastMessages(agent)).find((x) => x.whatsappMessageId === 'WA-IN-EDIT')
    expect(m).toMatchObject({ content: 'Mi presupuesto es 350' })
    expect(m?.editedAt).toBeTruthy()
    const revAgent = await agent.get<{ items: { content: string }[] }>(
      `/v1/conversations/${m?.conversationId}/messages/${m?.id}/revisions`,
    )
    expect(revAgent.status).toBe(200)
    expect(revAgent.body.data.items.map((r) => r.content)).toEqual(['Mi presupuesto es 300'])

    const del = parseEvolutionWebhook({
      event: 'messages.delete',
      data: { key: { id: 'WA-IN-EDIT', fromMe: false } },
    })
    await applyMessageUpdates(t.deps, A.tenantId, del.updates ?? [])
    m = (await lastMessages(agent)).find((x) => x.whatsappMessageId === 'WA-IN-EDIT')
    expect(m).toMatchObject({
      content: 'Mi presupuesto es 350',
      deletedBy: 'customer',
      deletedVia: 'customer',
    })
    expect(m?.deletedAt).toBeTruthy()
  })
})
