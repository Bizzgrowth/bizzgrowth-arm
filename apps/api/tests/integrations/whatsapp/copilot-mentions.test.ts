import { describe, expect, it } from 'vitest'
import { parseEvolutionWebhook } from '../../../src/integrations/whatsapp/evolution'

/*
 * Evolution (Baileys) en grupos: la mención a la línea llega en `contextInfo.mentionedJid`
 * (por LID o por teléfono) y la respuesta a un mensaje trae `stanzaId` + `participant` (quién
 * escribió lo citado). Con eso el copiloto sabe si le hablan. Ids ficticios.
 */

const GROUP = '120363000000000777@g.us'

function upsert(message: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return parseEvolutionWebhook({
    event: 'messages.upsert',
    data: {
      key: {
        remoteJid: GROUP,
        fromMe: false,
        id: 'MSG-1',
        participant: '573001110001@s.whatsapp.net',
      },
      pushName: 'Laura',
      message,
      messageTimestamp: 1_800_000_000,
      ...extra,
    },
  }).messages[0]
}

describe('menciones y respuestas en grupos (Evolution)', () => {
  it('Evolution 2.3.8: texto simple con `contextInfo` FUERA de `message` (forma real de producción)', () => {
    // Mensaje real  (ids ficticios): tipo `conversation`, la mención y la cita llegan
    // en `data.contextInfo`, al lado de `message`. Antes se perdían y el copiloto lo ignoraba.
    const m = upsert(
      { conversation: '@15550001111 hola', messageContextInfo: { threadId: [] } },
      {
        messageType: 'conversation',
        contextInfo: { mentionedJid: ['15550001111@lid'], groupMentions: [] },
      },
    )
    expect(m?.mentions).toEqual(['15550001111@lid'])
    const r = upsert(
      { conversation: 'sí' },
      { contextInfo: { stanzaId: 'OUT-7', participant: '15550001111@lid' } },
    )
    expect(r?.quotedId).toBe('OUT-7')
    expect(r?.quotedParticipant).toBe('15550001111@lid')
  })

  it('mención por LID: lee `mentionedJid` sin cita', () => {
    const m = upsert({
      extendedTextMessage: {
        text: '@15550001111 ajústame el 101',
        contextInfo: { mentionedJid: ['15550001111@lid'] },
      },
    })
    expect(m?.isGroup).toBe(true)
    expect(m?.mentions).toEqual(['15550001111@lid'])
    expect(m?.quotedId ?? null).toBeNull()
    expect(m?.waIdentity?.phone).toBe('+573001110001')
  })

  it('respuesta a un mensaje: id citado, su autor y el texto citado', () => {
    const m = upsert({
      extendedTextMessage: {
        text: 'sí',
        contextInfo: {
          stanzaId: 'OUT-9',
          participant: '15550001111@lid',
          quotedMessage: { conversation: 'Habitaciones: 0 → 2' },
        },
      },
    })
    expect(m?.quotedId).toBe('OUT-9')
    expect(m?.quotedParticipant).toBe('15550001111@lid')
    expect(m?.quotedText).toBe('Habitaciones: 0 → 2')
    expect(m?.mentions ?? null).toBeNull()
  })

  it('foto con pie y mención: también trae la mención', () => {
    const m = upsert({
      imageMessage: {
        mimetype: 'image/jpeg',
        caption: '@573000000101 para el 406',
        contextInfo: { mentionedJid: ['573000000101@s.whatsapp.net'] },
      },
    })
    expect(m?.type).toBe('image')
    expect(m?.mentions).toEqual(['573000000101@s.whatsapp.net'])
  })
})
