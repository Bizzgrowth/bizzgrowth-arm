import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../src/integrations/testing'
import { createTwilioProvider, ProviderError } from '../../src/integrations/whatsapp'
import { isTwilioMediaUrl } from '../../src/integrations/whatsapp/twilio'

/*
 * Caminos de Twilio no cubiertos en whatsapp.test.ts: multimedia saliente (MediaUrl pública),
 * Messaging Service, descarga de multimedia entrante con Basic Auth, estado de la cuenta
 * (conexión / "Probar conexión"), cuenta suspendida, credenciales rechazadas y grupos.
 */

const SID = `AC${'c'.repeat(32)}`
const TOKEN = 'k'.repeat(32)
const BASE = `https://api.twilio.com/2010-04-01/Accounts/${SID}`

describe('Twilio: multimedia, estado y errores', () => {
  it('envía media por URL pública con caption y usa el Messaging Service si existe', async () => {
    const f = fakeFetch(() => jsonResponse({ sid: 'SM9' }, 201))
    const p = createTwilioProvider(
      {
        accountSid: SID,
        authToken: TOKEN,
        fromNumber: '+14155238886',
        messagingServiceSid: `MG${'d'.repeat(32)}`,
      },
      f.fetch,
    )
    const r = await p.sendMedia('+573001234567', {
      url: 'https://cdn.inmo.test/p/1.webp',
      type: 'image',
      caption: 'Sala',
    })
    expect(r.messageId).toBe('SM9')
    const form = new URLSearchParams(f.calls[0]?.body)
    expect(form.get('MediaUrl')).toBe('https://cdn.inmo.test/p/1.webp')
    expect(form.get('Body')).toBe('Sala')
    expect(form.get('MessagingServiceSid')).toBe(`MG${'d'.repeat(32)}`)
    expect(form.get('From')).toBeNull()
  })

  it('descarga multimedia entrante con Basic Auth de la cuenta', async () => {
    const f = fakeFetch((r) =>
      r.url === `${BASE}/Messages/MM1/Media/ME1`
        ? new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
            headers: { 'content-type': 'image/jpeg' },
          })
        : null,
    )
    const p = createTwilioProvider(
      { accountSid: SID, authToken: TOKEN, fromNumber: '+14155238886' },
      f.fetch,
    )
    const file = await p.downloadMedia({
      id: `${BASE}/Messages/MM1/Media/ME1`,
      mimeType: 'image/jpeg',
    })
    expect(file.mimeType).toBe('image/jpeg')
    expect(f.calls[0]?.headers.authorization).toBe(
      `Basic ${Buffer.from(`${SID}:${TOKEN}`).toString('base64')}`,
    )
  })

  it('SEC-25: las credenciales no viajan a una URL de multimedia que no es de Twilio', async () => {
    const f = fakeFetch(() => new Response(new Uint8Array([1])))
    const p = createTwilioProvider(
      { accountSid: SID, authToken: TOKEN, fromNumber: '+14155238886' },
      f.fetch,
    )
    for (const id of [
      'https://atacante.test/robar',
      'http://api.twilio.com/2010-04-01/x',
      'https://api.twilio.com.atacante.test/x',
      'https://api.twilio.com:8443/x',
      'https://u:p@api.twilio.com/x',
      'http://169.254.169.254/latest/meta-data',
      'no-es-url',
    ]) {
      await expect(p.downloadMedia({ id, mimeType: 'image/jpeg' })).rejects.toBeInstanceOf(
        ProviderError,
      )
    }
    // Antes, cada una recibía `Authorization: Basic <SID:token>`.
    expect(f.calls).toHaveLength(0)
    expect(isTwilioMediaUrl(`${BASE}/Messages/MM1/Media/ME1`)).toBe(true)
    expect(isTwilioMediaUrl('https://media.twilio.com/x')).toBe(true)
  })

  it('estado: cuenta activa conectada; suspendida o 401 → credenciales inválidas; sin grupos', async () => {
    const active = createTwilioProvider(
      { accountSid: SID, authToken: TOKEN, fromNumber: '+14155238886' },
      fakeFetch((r) => (r.url === `${BASE}.json` ? jsonResponse({ status: 'active' }) : null))
        .fetch,
    )
    expect(await active.status()).toMatchObject({
      status: 'connected',
      phoneNumber: '+14155238886',
    })

    const suspended = createTwilioProvider(
      { accountSid: SID, authToken: TOKEN, fromNumber: '+14155238886' },
      fakeFetch(() => jsonResponse({ status: 'suspended' })).fetch,
    )
    await expect(suspended.status()).rejects.toMatchObject({ code: 'invalid_credentials' })

    const denied = createTwilioProvider(
      { accountSid: SID, authToken: TOKEN, fromNumber: '+14155238886' },
      fakeFetch(() => jsonResponse({ code: 20003, message: 'Authenticate' }, 401)).fetch,
    )
    await expect(denied.sendText('+573001234567', 'hola')).rejects.toMatchObject({
      code: 'invalid_credentials',
    })
    await expect(active.sendToGroup('120363@g.us', 'hola')).rejects.toBeInstanceOf(ProviderError)
  })
})
