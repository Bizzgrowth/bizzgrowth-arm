import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createEvolutionProvider,
  createMetaProvider,
  EVOLUTION_WEBHOOK_EVENTS,
  parseEvolutionWebhook,
  parseMetaWebhook,
} from '../../../src/integrations/whatsapp'
import { parseVcard } from '../../../src/integrations/whatsapp/evolution-messages'
import { nextDelivery, nextReactions } from '../../../src/modules/inbox-messages/updates'

/*
 * proveedores: eventos de Evolution v2.3 y Meta Cloud API que la Bandeja refleja
 * (estados, ediciones, borrados, reacciones, cita, contactos, sticker) y llamadas de las acciones
 * (reaccionar, editar, borrar para todos, leído, nota de voz, cita) con los campos oficiales.
 */

const jid = '573001112233@s.whatsapp.net'

describe('webhook de Evolution', () => {
  it('suscribe los eventos de actualización', () => {
    expect(EVOLUTION_WEBHOOK_EVENTS).toEqual(
      expect.arrayContaining([
        'MESSAGES_UPDATE',
        'MESSAGES_DELETE',
        'MESSAGES_EDITED',
        'SEND_MESSAGE',
      ]),
    )
  })

  it('MESSAGES_UPDATE: estados de Baileys (texto y numéricos); MESSAGES_DELETE; SEND_MESSAGE', () => {
    expect(
      parseEvolutionWebhook({
        event: 'MESSAGES_UPDATE',
        data: [
          { keyId: 'A', status: 'DELIVERY_ACK' },
          { keyId: 'B', status: 'READ' },
          { keyId: 'C', status: 5 },
          { keyId: 'D', status: 'DELETED', fromMe: false },
          { keyId: 'E', status: 'PENDING' },
        ],
      }).updates,
    ).toEqual([
      { kind: 'status', id: 'A', status: 'delivered' },
      { kind: 'status', id: 'B', status: 'read' },
      { kind: 'status', id: 'C', status: 'read' },
      { kind: 'delete', id: 'D', fromMe: false },
    ])
    expect(
      parseEvolutionWebhook({ event: 'messages.delete', data: { key: { id: 'X', fromMe: true } } })
        .updates,
    ).toEqual([{ kind: 'delete', id: 'X', fromMe: true }])
    expect(
      parseEvolutionWebhook({ event: 'send.message', data: { key: { id: 'S1' } } }).updates,
    ).toEqual([{ kind: 'status', id: 'S1', status: 'sent' }])
  })

  it('MESSAGES_UPSERT con reacción, REVOKE o edición → actualización (no un mensaje nuevo)', () => {
    const parsed = parseEvolutionWebhook({
      event: 'messages.upsert',
      data: [
        {
          key: { remoteJid: jid, fromMe: false, id: 'R' },
          message: { reactionMessage: { key: { id: 'T1' }, text: '👍' } },
        },
        {
          key: { remoteJid: jid, fromMe: false, id: 'P' },
          message: { protocolMessage: { type: 'REVOKE', key: { id: 'T2', fromMe: false } } },
        },
        {
          key: { remoteJid: jid, fromMe: false, id: 'E' },
          message: {
            editedMessage: {
              message: {
                protocolMessage: {
                  type: 14,
                  key: { id: 'T3', fromMe: false },
                  editedMessage: { extendedTextMessage: { text: 'nuevo texto' } },
                },
              },
            },
          },
        },
      ],
    })
    expect(parsed.messages).toHaveLength(0)
    expect(parsed.updates).toEqual([
      { kind: 'reaction', id: 'T1', emoji: '👍', fromMe: false },
      { kind: 'delete', id: 'T2', fromMe: false },
      { kind: 'edit', id: 'T3', text: 'nuevo texto', fromMe: false },
    ])
  })

  it('sticker con archivo, contactos (vCard), lugar con nombre y cita (`stanzaId`)', () => {
    const { messages } = parseEvolutionWebhook({
      event: 'messages.upsert',
      data: [
        {
          key: { remoteJid: jid, id: 'S' },
          message: { stickerMessage: { mimetype: 'image/webp' } },
        },
        {
          key: { remoteJid: jid, id: 'C' },
          message: {
            contactMessage: {
              displayName: 'Ana',
              vcard:
                'BEGIN:VCARD\nVERSION:3.0\nFN:Ana Pérez\nitem1.TEL;waid=573001234567:+57 300 1234567\nEND:VCARD',
            },
          },
        },
        {
          key: { remoteJid: jid, id: 'L' },
          message: {
            locationMessage: {
              degreesLatitude: 4.9,
              degreesLongitude: -74,
              name: 'Mirador del Parque',
              address: 'Chía',
            },
          },
        },
        {
          key: { remoteJid: jid, id: 'Q' },
          message: {
            extendedTextMessage: {
              text: 'sí',
              contextInfo: { stanzaId: 'ORIG', quotedMessage: { conversation: 'la sala' } },
            },
          },
        },
      ],
    })
    expect(messages[0]).toMatchObject({
      type: 'sticker',
      mediaRef: { id: 'S', mimeType: 'image/webp' },
    })
    expect(messages[1]?.contacts).toEqual([
      { name: 'Ana Pérez', phones: ['+573001234567'], organization: null },
    ])
    expect(messages[2]).toMatchObject({
      type: 'location',
      locationName: 'Mirador del Parque',
      locationAddress: 'Chía',
    })
    expect(messages[3]).toMatchObject({ quotedId: 'ORIG', quotedText: 'la sala' })
  })

  it('vCard: solo nombre y teléfonos (tope de 10)', () => {
    const many = Array.from({ length: 15 }, (_, i) => `TEL:+5730000000${i}`).join('\n')
    const v = parseVcard(`BEGIN:VCARD\nFN:X\n${many}\nNOTE:secreto\nEND:VCARD`)
    expect(v.name).toBe('X')
    expect(v.phones).toHaveLength(10)
  })
})

describe('Evolution 2.3.7 (MESSAGES_EDITED con el protocolMessage y PRESENCE_UPDATE)', () => {
  it('suscribe PRESENCE_UPDATE', () => {
    expect(EVOLUTION_WEBHOOK_EVENTS).toContain('PRESENCE_UPDATE')
  })

  it('MESSAGES_EDITED trae el `protocolMessage` tal cual: edición (14 / MESSAGE_EDIT) y borrado (REVOKE)', () => {
    const edit = parseEvolutionWebhook({
      event: 'MESSAGES_EDITED',
      data: {
        key: { remoteJid: jid, fromMe: false, id: 'ORIG-1' },
        type: 'MESSAGE_EDIT',
        editedMessage: { conversation: 'Ahora digo esto' },
        timestampMs: '1764300000000',
      },
    })
    expect(edit.updates).toEqual([
      { kind: 'edit', id: 'ORIG-1', text: 'Ahora digo esto', fromMe: false },
    ])
    const caption = parseEvolutionWebhook({
      event: 'messages.edited',
      data: {
        key: { id: 'ORIG-2', fromMe: true },
        type: 14,
        editedMessage: { imageMessage: { caption: 'Nuevo pie' } },
      },
    })
    expect(caption.updates?.[0]).toMatchObject({ kind: 'edit', id: 'ORIG-2', text: 'Nuevo pie' })
    const revoke = parseEvolutionWebhook({
      event: 'MESSAGES_EDITED',
      data: { key: { id: 'ORIG-3', fromMe: true }, type: 'REVOKE' },
    })
    expect(revoke.updates).toEqual([{ kind: 'delete', id: 'ORIG-3', fromMe: true }])
    expect(revoke.messages).toHaveLength(0)
  })

  it('PRESENCE_UPDATE: escribiendo, grabando y pausado; los grupos no', () => {
    const parse = (id: string, p: string) =>
      parseEvolutionWebhook({
        event: 'PRESENCE_UPDATE',
        data: { id, presences: { [id]: { lastKnownPresence: p } } },
      }).presence
    expect(parse(jid, 'composing')).toEqual([{ jid, state: 'composing' }])
    expect(parse(jid, 'recording')).toEqual([{ jid, state: 'recording' }])
    expect(parse(jid, 'available')).toEqual([{ jid, state: 'paused' }])
    expect(parse('1203630@g.us', 'composing')).toEqual([])
    // LID: la clave del participante puede no ser el id del chat.
    const lid = parseEvolutionWebhook({
      event: 'presence.update',
      data: { id: '12345@lid', presences: { '12345@lid:7': { lastKnownPresence: 'composing' } } },
    }).presence
    expect(lid).toEqual([{ jid: '12345@lid', state: 'composing' }])
  })

  it('suscribirse a la presencia: `/chat/sendPresence` con `paused` y `delay: 0` (no muestra nada)', async () => {
    const http = fakeFetch(() => jsonResponse({ presence: 'paused' }))
    const p = createEvolutionProvider(
      { apiUrl: 'https://evo.test', apiKey: 'k', instanceName: 'inst' },
      http.fetch,
    )
    await p.watchPresence?.('+573001112233')
    expect(http.calls[0]).toMatchObject({ method: 'POST' })
    expect(new URL(http.calls[0]?.url ?? '').pathname).toBe('/chat/sendPresence/inst')
    expect(http.calls[0]?.json).toEqual({ number: '573001112233', presence: 'paused', delay: 0 })
  })
})

describe('webhook de Meta Cloud API', () => {
  const body = (value: Record<string, unknown>) => ({
    entry: [{ changes: [{ value: { metadata: { phone_number_id: 'PN' }, ...value } }] }],
  })

  it('statuses → entrega/lectura; reacción → actualización; contactos, lugar y cita', () => {
    const parsed = parseMetaWebhook(
      body({
        statuses: [
          { id: 'w1', status: 'delivered' },
          { id: 'w2', status: 'read' },
          { id: 'w3', status: 'played' },
        ],
        messages: [
          {
            from: '573001112233',
            id: 'r',
            type: 'reaction',
            reaction: { message_id: 'w1', emoji: '😍' },
          },
          {
            from: '573001112233',
            id: 'c',
            type: 'contacts',
            contacts: [
              { name: { formatted_name: 'Ana' }, phones: [{ phone: '+57 300', wa_id: '57300' }] },
            ],
          },
          {
            from: '573001112233',
            id: 'l',
            type: 'location',
            location: {
              latitude: 4.9,
              longitude: -74,
              name: 'Mirador del Parque',
              address: 'Chía',
            },
            context: { id: 'w2' },
          },
        ],
      }),
      { phoneNumberId: 'PN' },
    )
    expect(parsed.updates).toEqual([
      { kind: 'status', id: 'w1', status: 'delivered' },
      { kind: 'status', id: 'w2', status: 'read' },
      { kind: 'status', id: 'w3', status: 'read' },
      { kind: 'reaction', id: 'w1', emoji: '😍', fromMe: false },
    ])
    expect(parsed.messages).toHaveLength(2)
    expect(parsed.messages[0]).toMatchObject({
      type: 'text',
      contacts: [{ name: 'Ana', phones: ['+57300'] }],
    })
    expect(parsed.messages[1]).toMatchObject({ locationName: 'Mirador del Parque', quotedId: 'w2' })
  })
})

describe('acciones en los proveedores', () => {
  it('Evolution: reacción, edición, borrado, leído, cita y nota de voz con los campos de v2.3', async () => {
    const http = fakeFetch(() => jsonResponse({ key: { id: 'OUT' } }))
    const p = createEvolutionProvider(
      {
        apiUrl: 'https://evo.test',
        apiKey: 'k',
        instanceName: 'inst',
        loadMedia: async () => ({ data: new Uint8Array([1, 2]), mimeType: 'audio/webm' }),
      },
      http.fetch,
    )
    const target = { id: 'MSG', fromMe: true, text: 'hola' }
    await p.react?.('+573001112233', target, '👍')
    await p.editMessage?.('+573001112233', target, 'editado')
    await p.deleteForEveryone?.('+573001112233', target)
    await p.markRead?.('+573001112233', { id: 'IN', fromMe: false })
    await p.sendText('+573001112233', 'respuesta', { replyTo: target })
    await p.sendMedia('+573001112233', { url: '/media/x.webm', type: 'audio', voice: true })
    const calls = http.calls.map((c) => ({
      method: c.method,
      path: new URL(c.url).pathname,
      body: c.json,
    }))
    const key = { remoteJid: jid, fromMe: true, id: 'MSG' }
    expect(calls[0]).toMatchObject({
      path: '/message/sendReaction/inst',
      body: { key, reaction: '👍' },
    })
    expect(calls[1]).toMatchObject({
      path: '/chat/updateMessage/inst',
      body: { key, text: 'editado' },
    })
    expect(calls[2]).toMatchObject({
      method: 'DELETE',
      path: '/chat/deleteMessageForEveryone/inst',
      body: { id: 'MSG', remoteJid: jid, fromMe: true },
    })
    expect(calls[3]).toMatchObject({ path: '/chat/markMessageAsRead/inst' })
    expect(calls[4]).toMatchObject({ body: { quoted: { key, message: { conversation: 'hola' } } } })
    expect(calls[5]).toMatchObject({
      path: '/message/sendWhatsAppAudio/inst',
      body: { encoding: true },
    })
  })

  it('Meta: cita (`context`), reacción, leído y nota de voz subida por id con `voice: true`', async () => {
    const http = fakeFetch((req) =>
      new URL(req.url).pathname.endsWith('/media')
        ? jsonResponse({ id: 'MEDIA-1' })
        : jsonResponse({ messages: [{ id: 'wamid.X' }] }),
    )
    const p = createMetaProvider(
      {
        phoneNumberId: 'PN',
        accessToken: 't',
        graphVersion: 'v21.0',
        templateLanguage: 'es',
        graphUrl: 'https://graph.test',
        loadMedia: async () => ({ data: new Uint8Array([1]), mimeType: 'audio/ogg' }),
      },
      http.fetch,
    )
    await p.sendText('+573001112233', 'hola', { replyTo: { id: 'wamid.Q', fromMe: false } })
    await p.react?.('+573001112233', { id: 'wamid.Q', fromMe: false }, '❤️')
    await p.markRead?.('+573001112233', { id: 'wamid.Q', fromMe: false })
    await p.sendMedia('+573001112233', {
      url: '/media/t/whatsapp/out/v.ogg',
      type: 'audio',
      voice: true,
    })
    const json = http.calls.map((c) => c.json as Record<string, unknown> | undefined)
    expect(json[0]).toMatchObject({ context: { message_id: 'wamid.Q' } })
    expect(json[1]).toMatchObject({
      type: 'reaction',
      reaction: { message_id: 'wamid.Q', emoji: '❤️' },
    })
    expect(json[2]).toMatchObject({ status: 'read', message_id: 'wamid.Q' })
    expect(new URL(http.calls[3]?.url ?? '').pathname).toBe('/v21.0/PN/media')
    expect(json[4]).toMatchObject({ type: 'audio', audio: { id: 'MEDIA-1', voice: true } })
    // Meta no tiene editar ni borrar para todos: el proveedor ni siquiera lo ofrece.
    expect(p.editMessage).toBeUndefined()
    expect(p.deleteForEveryone).toBeUndefined()
  })
})

describe('reglas de los cambios', () => {
  it('la entrega no retrocede y `failed` solo antes de entregarse', () => {
    expect(nextDelivery('sent', 'delivered')).toBe('delivered')
    expect(nextDelivery('read', 'delivered')).toBeNull()
    expect(nextDelivery('delivered', 'failed')).toBeNull()
    expect(nextDelivery('pending', 'failed')).toBe('failed')
  })

  it('una reacción por autor; sin emoji se quita', () => {
    const at = new Date('2026-11-28T10:00:00Z')
    let list = nextReactions([], 'customer', null, '👍', at)
    list = nextReactions(list, 'customer', null, '❤️', at)
    list = nextReactions(list, 'team', 'u1', '🔥', at)
    expect(list.map((r) => r.emoji)).toEqual(['❤️', '🔥'])
    expect(nextReactions(list, 'team', 'u1', null, at).map((r) => r.emoji)).toEqual(['❤️'])
  })
})
