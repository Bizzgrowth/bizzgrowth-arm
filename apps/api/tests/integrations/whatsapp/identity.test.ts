import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createMetaProvider,
  evolutionAddress,
  identityKeys,
  isHiddenNumberKey,
  leadWhatsappAddress,
  parseEvolutionWebhook,
  parseMetaWebhook,
  parseSenderKey,
  senderKey,
} from '../../../src/integrations/whatsapp/index'

/* identidad de un cliente de WhatsApp por proveedor (teléfono, LID, BSUID, usuario). */

const evo = (key: Record<string, unknown>) =>
  parseEvolutionWebhook({
    event: 'messages.upsert',
    data: { key: { id: 'K', ...key }, pushName: 'Caro', message: { conversation: 'hola' } },
  }).messages[0]

describe('claves del remitente', () => {
  it('teléfono › LID › BSUID; nunca un teléfono inventado', () => {
    expect(senderKey({ phone: '+573001234567', lid: '123456', bsuid: null })).toBe('+573001234567')
    expect(senderKey({ phone: null, lid: '123456', bsuid: 'CO.99999' })).toBe('123456@lid')
    expect(senderKey({ phone: null, lid: null, bsuid: 'CO.99999' })).toBe('CO.99999')
    expect(senderKey({ phone: null, lid: null, bsuid: null })).toBeNull()
  })

  it('lee las claves de hoy y la `+lid…` de antes', () => {
    expect(parseSenderKey('+573001234567')).toEqual({
      phone: '+573001234567',
      lid: null,
      bsuid: null,
    })
    expect(parseSenderKey('15612843692170@lid')).toEqual({
      phone: null,
      lid: '15612843692170',
      bsuid: null,
    })
    expect(parseSenderKey('+lid15612843692170')).toEqual({
      phone: null,
      lid: '15612843692170',
      bsuid: null,
    })
    expect(parseSenderKey('CO.ENT.11815799212886844830').bsuid).toBe('CO.ENT.11815799212886844830')
    expect(isHiddenNumberKey('15612843692170@lid')).toBe(true)
    expect(isHiddenNumberKey('+573001234567')).toBe(false)
  })

  it('huellas de exclusión: LID en las dos formas (las revocaciones viejas siguen valiendo)', () => {
    expect(identityKeys({ phone: null, lid: '123456', bsuid: null })).toEqual([
      '123456@lid',
      '+lid123456',
    ])
  })

  it('dirección de envío de un lead: Evolution acepta el JID y el `+lid` heredado', () => {
    expect(leadWhatsappAddress({ phone: null, whatsappLid: '123456' })).toBe('123456@lid')
    expect(evolutionAddress('123456@lid')).toBe('123456@lid')
    expect(evolutionAddress('+lid123456')).toBe('123456@lid')
  })
})

describe('Evolution v2.3.x: messages.upsert', () => {
  it('@lid SIN alterno (forma de producción) → solo el LID', () => {
    const m = evo({
      remoteJid: '15612843692170@lid',
      fromMe: false,
      participant: '',
      addressingMode: 'lid',
    })
    expect(m).toMatchObject({
      from: '15612843692170@lid',
      replyTo: '15612843692170@lid',
      senderName: 'Caro',
      waIdentity: { phone: null, lid: '15612843692170', bsuid: null },
    })
  })

  it('@lid con remoteJidAlt (Baileys 7) o senderPn (6.7) → teléfono y LID', () => {
    expect(
      evo({ remoteJid: '111222333@lid', remoteJidAlt: '573001234567@s.whatsapp.net' })?.waIdentity,
    ).toEqual({ phone: '+573001234567', lid: '111222333', bsuid: null })
    expect(evo({ remoteJid: '111222333@lid', senderPn: '573001234567' })?.from).toBe(
      '+573001234567',
    )
    // Teléfono como chat y LID como alterno.
    expect(
      evo({ remoteJid: '573001234567@s.whatsapp.net', remoteJidAlt: '111222333@lid' })?.waIdentity,
    ).toEqual({ phone: '+573001234567', lid: '111222333', bsuid: null })
  })

  it('mensaje propio (fromMe): senderPn puede ser el número de la inmobiliaria y se ignora', () => {
    const m = evo({
      remoteJid: '111222333@lid',
      fromMe: true,
      senderPn: '573110000000@s.whatsapp.net',
    })
    expect(m?.waIdentity).toEqual({ phone: null, lid: '111222333', bsuid: null })
  })

  it('grupos: el remitente es el integrante (participant / participantAlt)', () => {
    const m = evo({
      remoteJid: '120363@g.us',
      participant: '444555@lid',
      participantAlt: '573009998877@s.whatsapp.net',
    })
    expect(m).toMatchObject({ isGroup: true, replyTo: '120363@g.us', from: '+573009998877' })
  })
})

describe('Meta Cloud API: BSUID y nombre de usuario', () => {
  const body = (contact: Record<string, unknown>, message: Record<string, unknown>) => ({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: '1' },
              contacts: [contact],
              messages: [{ id: 'wamid.1', type: 'text', text: { body: 'hola' }, ...message }],
            },
          },
        ],
      },
    ],
  })

  it('sin teléfono (usuario con nombre de usuario) → BSUID como clave y dirección', () => {
    const [m] = parseMetaWebhook(
      body(
        { profile: { name: 'Sheena', username: 'realsheena' }, user_id: 'US.13491208655302741918' },
        { from_user_id: 'US.13491208655302741918' },
      ),
    ).messages
    expect(m).toMatchObject({
      from: 'US.13491208655302741918',
      replyTo: 'US.13491208655302741918',
      senderName: 'Sheena',
      senderHandle: '@realsheena',
      waIdentity: { phone: null, lid: null, bsuid: 'US.13491208655302741918' },
    })
  })

  it('con teléfono y BSUID → los dos (como siempre, la clave es el teléfono)', () => {
    const [m] = parseMetaWebhook(
      body(
        { profile: { name: 'Ana' }, wa_id: '573001234567', user_id: 'CO.555666777' },
        { from: '573001234567', from_user_id: 'CO.555666777' },
      ),
    ).messages
    expect(m).toMatchObject({
      from: '+573001234567',
      replyTo: '573001234567',
      waIdentity: { phone: '+573001234567', bsuid: 'CO.555666777' },
    })
  })

  it('envío: a un BSUID va en `recipient` (sin `to`); a un teléfono, `to` como siempre', async () => {
    const f = fakeFetch(() => jsonResponse({ messages: [{ id: 'w' }] }))
    const p = createMetaProvider(
      {
        phoneNumberId: '1',
        accessToken: 'tok'.repeat(10),
        graphVersion: 'v21.0',
        templateLanguage: 'es',
      },
      f.fetch,
    )
    await p.sendText('CO.555666777', 'hola')
    await p.sendText('+573001234567', 'hola')
    expect(f.calls[0]?.json).toMatchObject({ recipient: 'CO.555666777' })
    expect(f.calls[0]?.json).not.toHaveProperty('to')
    expect(f.calls[1]?.json).toMatchObject({ to: '573001234567' })
  })
})
