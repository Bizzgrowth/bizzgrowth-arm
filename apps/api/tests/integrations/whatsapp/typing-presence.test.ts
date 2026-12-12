import { describe, expect, it } from 'vitest'
import { createMetaMessagingProvider } from '../../../src/integrations/meta-messaging/provider'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import { createEvolutionProvider, createMetaProvider } from '../../../src/integrations/whatsapp'

/*
 * «escribiendo…» del Empleado IA por proveedor:
 *  - Evolution: `/chat/sendPresence` `composing` con la duración pedida (Evolution responde al
 *    terminarla) y `paused` con `delay: 0`; con chats por LID va al `<lid>@lid` (Baileys pone
 *    nuestro LID como remitente: `sendPresenceUpdate` de 7.0.0-rc14).
 *  - Meta Cloud API: `status: read` + `typing_indicator` atado al mensaje recibido; se apaga solo
 *    al responder o a los 25 s («Typing indicators»), así que `paused` no envía nada.
 *  - Instagram/Messenger: `typing_on` / `typing_off` («Sender actions»).
 */

describe('sendPresence con estado y duración', () => {
  it('Evolution: composing 12 s, paused inmediato, LID tal cual y topes', async () => {
    const http = fakeFetch(() => jsonResponse({ presence: 'composing' }))
    const p = createEvolutionProvider(
      { apiUrl: 'https://evo.test', apiKey: 'k', instanceName: 'inst' },
      http.fetch,
    )
    await p.sendPresence('573001112233', { state: 'composing', durationMs: 12_000 })
    await p.sendPresence('15612843692170@lid', { state: 'paused' })
    await p.sendPresence('573001112233', { durationMs: 90_000 })
    await p.sendPresence('573001112233')
    expect(http.calls.map((c) => new URL(c.url).pathname)).toEqual(
      Array(4).fill('/chat/sendPresence/inst'),
    )
    expect(http.calls.map((c) => c.json)).toEqual([
      { number: '573001112233', presence: 'composing', delay: 12_000 },
      { number: '15612843692170@lid', presence: 'paused', delay: 0 },
      { number: '573001112233', presence: 'composing', delay: 20_000 },
      { number: '573001112233', presence: 'composing', delay: 5000 },
    ])
  })

  it('Meta Cloud API: typing_indicator con el mensaje recibido; sin mensaje o paused, nada', async () => {
    const http = fakeFetch(() => jsonResponse({ success: true }))
    const p = createMetaProvider(
      {
        phoneNumberId: 'PN',
        accessToken: 't',
        graphVersion: 'v21.0',
        templateLanguage: 'es',
        graphUrl: 'https://graph.test',
      },
      http.fetch,
    )
    await p.sendPresence('+573001112233', { messageId: 'wamid.IN', durationMs: 12_000 })
    await p.sendPresence('+573001112233', { messageId: 'wamid.IN', state: 'paused' })
    await p.sendPresence('+573001112233')
    expect(http.calls).toHaveLength(1)
    expect(http.calls[0]?.json).toEqual({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: 'wamid.IN',
      typing_indicator: { type: 'text' },
    })
  })

  it('Instagram/Messenger: typing_on y typing_off', async () => {
    const http = fakeFetch(() => jsonResponse({ recipient_id: 'IG-1' }))
    const p = createMetaMessagingProvider(
      {
        platform: 'instagram',
        host: 'instagram',
        accountId: 'ACC',
        accessToken: 't',
        graphVersion: 'v25.0',
      },
      http.fetch,
    )
    await p.sendPresence('IG-1', { state: 'composing' })
    await p.sendPresence('IG-1', { state: 'paused' })
    expect(http.calls.map((c) => c.json)).toEqual([
      { recipient: { id: 'IG-1' }, sender_action: 'typing_on' },
      { recipient: { id: 'IG-1' }, sender_action: 'typing_off' },
    ])
  })
})
