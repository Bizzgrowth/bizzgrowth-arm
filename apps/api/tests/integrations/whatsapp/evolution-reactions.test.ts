import { describe, expect, it } from 'vitest'
import { parseEvolutionWebhook } from '../../../src/integrations/whatsapp'

/*
 * Reacciones de Evolution 2.3.8 (`messages.upsert` con `message.reactionMessage`): además de
 * la actualización para la Bandeja, se conserva quién reaccionó, el chat, el mensaje reaccionado y
 * el emoji (lo usa el copiloto para 👍/👎 sobre su resumen). Ids, LID y números ficticios.
 */

const GROUP = '120363000000000901@g.us'

const upsert = (data: Record<string, unknown>) =>
  parseEvolutionWebhook({ event: 'messages.upsert', instance: 'inst', data })

describe('reacción de Evolution 2.3.8', () => {
  it('grupo: autor por `participant` (LID) + `participantAlt` (teléfono), chat y mensaje', () => {
    const parsed = upsert({
      key: {
        remoteJid: GROUP,
        fromMe: false,
        id: 'RX1',
        participant: '201000000000901@lid',
        participantAlt: '573001119001@s.whatsapp.net',
      },
      pushName: 'Laura',
      message: {
        reactionMessage: {
          key: {
            remoteJid: GROUP,
            fromMe: true,
            id: 'SUM1',
            participant: '573000009001@s.whatsapp.net',
          },
          text: '👍🏽',
          senderTimestampMs: '1796500000000',
        },
      },
      contextInfo: { expiration: 0 },
      messageType: 'reactionMessage',
      messageTimestamp: 1796500000,
    })
    expect(parsed.messages).toEqual([])
    // sumó quién reaccionó (para los grupos en la Bandeja): se comprueba lo esencial.
    expect(parsed.updates).toHaveLength(1)
    expect(parsed.updates?.[0]).toMatchObject({
      kind: 'reaction',
      id: 'SUM1',
      emoji: '👍🏽',
      fromMe: false,
    })
    expect(parsed.reactions).toHaveLength(1)
    expect(parsed.reactions?.[0]).toMatchObject({
      type: 'reaction',
      isGroup: true,
      replyTo: GROUP,
      messageId: 'RX1',
      fromMe: false,
      text: '',
      waIdentity: { phone: '+573001119001', lid: '201000000000901' },
      reaction: { action: 'react', emoji: '👍🏽', mid: 'SUM1' },
    })
  })

  it('chat directo por LID con `senderPn`; reacción vacía = quitarla', () => {
    const parsed = upsert({
      key: {
        remoteJid: '201000000000902@lid',
        fromMe: false,
        id: 'RX2',
        senderPn: '573001119002@s.whatsapp.net',
      },
      message: {
        reactionMessage: {
          key: { remoteJid: '201000000000902@lid', fromMe: true, id: 'SUM2' },
          text: '',
        },
      },
    })
    expect(parsed.updates).toEqual([{ kind: 'reaction', id: 'SUM2', emoji: null, fromMe: false }])
    expect(parsed.reactions?.[0]).toMatchObject({
      isGroup: false,
      replyTo: '201000000000902@lid',
      waIdentity: { phone: '+573001119002', lid: '201000000000902' },
      reaction: { action: 'unreact', emoji: null, mid: 'SUM2' },
    })
  })

  it('la reacción de la propia línea (`fromMe`) solo va a la Bandeja', () => {
    const parsed = upsert({
      key: { remoteJid: GROUP, fromMe: true, id: 'RX3' },
      message: { reactionMessage: { key: { id: 'X' }, text: '👍' } },
    })
    expect(parsed.updates).toEqual([{ kind: 'reaction', id: 'X', emoji: '👍', fromMe: true }])
    expect(parsed.reactions).toBeUndefined()
  })
})
