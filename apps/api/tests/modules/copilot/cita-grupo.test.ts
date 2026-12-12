import { describe, expect, it } from 'vitest'
import { quotedOf } from '../../../src/integrations/whatsapp/evolution-messages'
import { quoteOf } from '../../../src/modules/copilot/store'
import type { InboundJob } from '../../../src/modules/messaging/pipeline/shared'

/*
 * Producción: en un grupo el copiloto respondía citando el mensaje de la persona, pero la
 * cita iba sin `participant` y Evolution ponía el GRUPO como autor de lo citado → el celular mostraba
 * la respuesta VACÍA. La cita en grupo lleva el JID de quien escribió; en chat directo no hace falta.
 */

const GROUP = '120363000000000999@g.us'
const job = (over: Partial<InboundJob>) =>
  ({
    messageId: 'IN-1',
    text: '@15550001111 hola',
    isGroup: true,
    replyTo: GROUP,
    from: '+lid1561000000070',
    waIdentity: { phone: null, lid: '1561000000070', bsuid: null },
    ...over,
  }) as unknown as InboundJob

describe('cita del copiloto en grupos (autor del mensaje citado)', () => {
  it('en un grupo la cita lleva el LID de la persona como `participant`', () => {
    const ref = quoteOf(job({}))
    expect(ref).toEqual({
      id: 'IN-1',
      fromMe: false,
      text: '@15550001111 hola',
      participant: '1561000000070@lid',
    })
    expect(quotedOf(GROUP, ref)).toEqual({
      quoted: {
        key: { remoteJid: GROUP, fromMe: false, id: 'IN-1', participant: '1561000000070@lid' },
        message: { conversation: '@15550001111 hola' },
      },
    })
  })

  it('con teléfono (sin LID) usa su JID de teléfono', () => {
    const ref = quoteOf(
      job({
        from: '+573001110001',
        waIdentity: { phone: '+573001110001', lid: null, bsuid: null } as InboundJob['waIdentity'],
      }),
    )
    expect(ref.participant).toBe('573001110001@s.whatsapp.net')
  })

  it('en chat directo no agrega `participant`', () => {
    const ref = quoteOf(job({ isGroup: false, replyTo: '+573001110001' }))
    expect(ref.participant).toBeUndefined()
    expect(quotedOf('+573001110001', ref).quoted?.key).not.toHaveProperty('participant')
  })
})
