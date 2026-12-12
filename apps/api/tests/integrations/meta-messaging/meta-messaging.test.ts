import { describe, expect, it } from 'vitest'
import {
  IG_ACCOUNT,
  IGSID,
  ig,
  messenger,
  PAGE_ID,
  PSID,
} from '../../../src/integrations/meta-messaging/fixtures'
import {
  createMetaMessagingProvider,
  META_PAGE_INBOX_APP_ID,
  plainText,
  splitText,
  TEXT_LIMIT,
} from '../../../src/integrations/meta-messaging/provider'
import { parseMetaMessagingWebhook } from '../../../src/integrations/meta-messaging/webhook'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import { ProviderError } from '../../../src/integrations/whatsapp'
import { signMetaBody, verifyMetaSignature } from '../../../src/integrations/whatsapp/meta'
import { createProviderFactory } from '../../../src/integrations/whatsapp/registry'

/*
 * Instagram Direct y Messenger: parser del webhook con payloads de la doc de Meta (fixtures.ts),
 * Send API (texto, adjuntos, typing, HUMAN_AGENT), errores (ventana, token) y firma.
 */

describe('webhook de Instagram (payloads de la doc de Meta)', () => {
  const parse = (body: unknown) => parseMetaMessagingWebhook(body, 'instagram').messages

  it('texto: remitente IGSID, cuenta en entry.id, fecha en ms', () => {
    const out = parseMetaMessagingWebhook(ig.text('Hola'), 'instagram')
    expect(out.accounts).toEqual([IG_ACCOUNT])
    expect(out.messages).toHaveLength(1)
    expect(out.messages[0]).toMatchObject({
      provider: 'instagram',
      channelType: 'instagram',
      from: IGSID,
      replyTo: IGSID,
      type: 'text',
      text: 'Hola',
      fromMe: false,
      isGroup: false,
    })
    expect(out.messages[0]?.timestamp.toISOString()).toBe('2025-11-11T23:11:11.000Z')
  })

  it('imagen y audio: referencia a la URL de la CDN (se descarga sin token)', () => {
    const [img] = parse(ig.image())
    expect(img).toMatchObject({
      type: 'image',
      mediaRef: { id: expect.stringContaining('lookaside.fbsbx.com') },
    })
    const [aud] = parse(ig.audio())
    expect(aud).toMatchObject({ type: 'audio', mediaRef: { voice: true } })
  })

  it('echo: enviado por la cuenta (fromMe) y el contacto es el destinatario', () => {
    const [m] = parse(ig.echo('Te comparto opciones'))
    expect(m).toMatchObject({
      fromMe: true,
      from: IGSID,
      text: 'Te comparto opciones',
      echo: { appId: null },
    })
  })

  it('respuesta a historia, mención en historia, postback y quick reply', () => {
    expect(parse(ig.storyReply())[0]).toMatchObject({
      type: 'text',
      storyReply: { id: '17900000000000001' },
    })
    expect(parse(ig.storyMention())[0]).toMatchObject({ type: 'story_mention', mediaRef: null })
    expect(parse(ig.postback())[0]).toMatchObject({
      type: 'button',
      text: 'Ver apartamentos',
      buttonPayload: 'VER_APARTAMENTOS',
    })
    expect(parse(ig.quickReply())[0]).toMatchObject({
      type: 'button',
      text: 'Arriendo',
      buttonPayload: 'ARRIENDO',
    })
  })

  it('reacción (react/unreact) → tipo reaction con id único por acción', () => {
    const [r1] = parse(ig.reaction('react'))
    const [r2] = parse(ig.reaction('unreact'))
    expect(r1).toMatchObject({ type: 'reaction', reaction: { action: 'react', emoji: '❤️' } })
    expect(r2).toMatchObject({ type: 'reaction', reaction: { action: 'unreact' } })
    expect(r1?.messageId).not.toBe(r2?.messageId)
  })

  it('mensaje borrado → solo el aviso de borrado ; lectura y objeto equivocado → se ignoran', () => {
    // la Bandeja marca «eliminado» el mensaje anulado; no es un mensaje nuevo ni va a la IA.
    const deleted = parse(ig.deleted())
    expect(deleted).toHaveLength(1)
    expect(deleted[0]).toMatchObject({ deleted: true, text: '', type: 'unknown' })
    expect(deleted[0]?.quotedId).toBeTruthy()
    expect(parse(ig.read())).toHaveLength(0)
    expect(parseMetaMessagingWebhook(ig.text(), 'messenger').messages).toHaveLength(0)
    expect(parse({ object: 'instagram', entry: 'x' })).toHaveLength(0)
  })
})

describe('webhook de Messenger (payloads de la doc de Meta)', () => {
  const parse = (body: unknown) => parseMetaMessagingWebhook(body, 'messenger').messages

  it('texto, quick reply, imagen y postback', () => {
    expect(parse(messenger.text())[0]).toMatchObject({
      provider: 'messenger',
      from: PSID,
      text: 'hello, world!',
      messageId: 'mid.1457764197618:41d102a3e1ae206a38',
    })
    expect(parse(messenger.quickReply())[0]).toMatchObject({ type: 'button', text: 'Compra' })
    expect(parse(messenger.image())[0]).toMatchObject({ type: 'image' })
    expect(parse(messenger.postback())[0]).toMatchObject({
      type: 'button',
      buttonPayload: 'USER-DEFINED-PAYLOAD',
    })
  })

  it('echo de nuestra app y de la bandeja de la página (app_id)', () => {
    expect(parse(messenger.echoOwnApp())[0]).toMatchObject({
      fromMe: true,
      from: PSID,
      echo: { appId: '1517776481860111' },
    })
    expect(parse(messenger.echoInbox())[0]?.echo?.appId).toBe(META_PAGE_INBOX_APP_ID)
  })

  it('reacción', () => {
    expect(parse(messenger.reaction())[0]).toMatchObject({ type: 'reaction' })
  })
})

describe('firma X-Hub-Signature-256', () => {
  it('válida con el secreto de la app; inválida con otro secreto o cuerpo alterado', () => {
    const body = JSON.stringify(ig.text())
    const sig = signMetaBody(body, 'secreto-app-ig')
    expect(verifyMetaSignature(body, sig, 'secreto-app-ig')).toBe(true)
    expect(verifyMetaSignature(body, sig, 'otro-secreto')).toBe(false)
    expect(verifyMetaSignature(`${body} `, sig, 'secreto-app-ig')).toBe(false)
    expect(verifyMetaSignature(body, undefined, 'secreto-app-ig')).toBe(false)
  })
})

describe('texto para Instagram/Messenger', () => {
  it('quita el formato de WhatsApp sin tocar precios ni emojis', () => {
    expect(plainText('🏠 *Apto Laureles*\n💰 $1.200.000 _negociable_')).toBe(
      '🏠 Apto Laureles\n💰 $1.200.000 negociable',
    )
    expect(plainText('2*3 = 6')).toBe('2*3 = 6')
  })

  it('parte los textos largos: Instagram 1000 bytes, Messenger 2000 caracteres', () => {
    const long = `${'Hola qué tal. '.repeat(120)}fin`
    const ig = splitText(long, TEXT_LIMIT.instagram)
    expect(ig.length).toBeGreaterThan(1)
    for (const p of ig) expect(Buffer.byteLength(p, 'utf8')).toBeLessThanOrEqual(1000)
    expect(ig.join(' ').replace(/\s+/g, ' ')).toBe(long.replace(/\s+/g, ' ').trim())
    const emoji = '🏠'.repeat(400) // 4 bytes cada uno
    for (const p of splitText(emoji, TEXT_LIMIT.instagram)) {
      expect(Buffer.byteLength(p, 'utf8')).toBeLessThanOrEqual(1000)
    }
    expect(splitText(long, TEXT_LIMIT.messenger)).toHaveLength(1)
  })
})

describe('Send API', () => {
  const graph = () =>
    fakeFetch(
      (r) =>
        r.url.includes('/messages')
          ? jsonResponse({ recipient_id: IGSID, message_id: 'm_1' })
          : null,
      (r) =>
        r.url.includes('/me?fields=')
          ? jsonResponse({ user_id: IG_ACCOUNT, username: 'inmo_andina', name: 'Andina' })
          : null,
      (r) => (r.url.includes('/subscribed_apps') ? jsonResponse({ success: true }) : null),
      (r) =>
        r.url.includes(`/${PAGE_ID}?fields=id,name`)
          ? jsonResponse({ id: PAGE_ID, name: 'Andina Propiedades' })
          : null,
      (r) =>
        r.url.includes(`/${IGSID}?fields=name,username`)
          ? jsonResponse({ name: 'Laura Gómez', username: 'laura.g' })
          : null,
    )

  it('Instagram: texto RESPONSE en graph.instagram.com con Bearer', async () => {
    const http = graph()
    const p = createMetaMessagingProvider(
      {
        platform: 'instagram',
        host: 'instagram',
        accountId: IG_ACCOUNT,
        accessToken: 'IGAA'.padEnd(40, 'x'),
        graphVersion: 'v25.0',
      },
      http.fetch,
    )
    const res = await p.sendText(IGSID, '*Hola*')
    expect(res.messageId).toBe('m_1')
    const call = http.calls[0]
    expect(call?.url).toBe(`https://graph.instagram.com/v25.0/${IG_ACCOUNT}/messages`)
    expect(call?.headers.authorization).toMatch(/^Bearer IGAA/)
    expect(call?.json).toEqual({
      recipient: { id: IGSID },
      messaging_type: 'RESPONSE',
      message: { text: 'Hola' },
    })
  })

  it('HUMAN_AGENT, adjunto por URL, typing y perfil del remitente', async () => {
    const http = graph()
    const p = createMetaMessagingProvider(
      {
        platform: 'instagram',
        host: 'instagram',
        accountId: IG_ACCOUNT,
        accessToken: 'x'.repeat(40),
        graphVersion: 'v25.0',
      },
      http.fetch,
    )
    await p.sendText(IGSID, 'Respuesta del asesor', { humanAgent: true })
    expect(http.calls[0]?.json).toMatchObject({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' })
    await p.sendMedia(IGSID, { url: 'https://cdn.test/foto.jpg', type: 'image' })
    expect(http.calls[1]?.json).toMatchObject({
      message: { attachment: { type: 'image', payload: { url: 'https://cdn.test/foto.jpg' } } },
    })
    await p.sendPresence(IGSID)
    expect(http.calls[2]?.json).toEqual({ recipient: { id: IGSID }, sender_action: 'typing_on' })
    expect(await p.senderProfile?.(IGSID)).toEqual({ name: 'Laura Gómez', handle: '@laura.g' })
  })

  it('connect: GET /me (Instagram Login) + suscripción de la cuenta a la app', async () => {
    const http = graph()
    const p = createMetaMessagingProvider(
      {
        platform: 'instagram',
        host: 'instagram',
        accountId: '00000',
        accessToken: 'x'.repeat(40),
        graphVersion: 'v25.0',
      },
      http.fetch,
    )
    const st = await p.connect()
    expect(st).toMatchObject({
      status: 'connected',
      externalId: IG_ACCOUNT,
      accountHandle: '@inmo_andina',
    })
    const sub = http.calls.find((c) => c.url.includes('subscribed_apps'))
    expect(sub?.url).toContain(`/${IG_ACCOUNT}/subscribed_apps?subscribed_fields=messages,`)
    expect(sub?.method).toBe('POST')
  })

  it('Messenger: página en graph.facebook.com', async () => {
    const http = graph()
    const p = createMetaMessagingProvider(
      {
        platform: 'messenger',
        host: 'facebook',
        accountId: PAGE_ID,
        accessToken: 'x'.repeat(40),
        graphVersion: 'v25.0',
      },
      http.fetch,
    )
    expect(await p.status()).toMatchObject({
      externalId: PAGE_ID,
      accountHandle: 'Andina Propiedades',
    })
    await p.sendText(PSID, 'hola')
    expect(http.calls.at(-1)?.url).toBe(`https://graph.facebook.com/v25.0/${PAGE_ID}/messages`)
  })

  it('errores: fuera de ventana (10/2534022, 10/2018278), token (190), destinatario (551)', async () => {
    const fail = (error: unknown, status = 400) =>
      createMetaMessagingProvider(
        {
          platform: 'instagram',
          host: 'instagram',
          accountId: IG_ACCOUNT,
          accessToken: 'x'.repeat(40),
          graphVersion: 'v25.0',
        },
        fakeFetch(() => jsonResponse({ error }, status)).fetch,
      )
    const code = async (error: unknown, status?: number) => {
      try {
        await fail(error, status).sendText(IGSID, 'x')
        return 'ok'
      } catch (err) {
        return err instanceof ProviderError ? err.code : 'otro'
      }
    }
    expect(
      await code({
        code: 10,
        error_subcode: 2534022,
        message: 'This message is sent outside of allowed window.',
      }),
    ).toBe('outside_window')
    expect(
      await code({ code: 10, error_subcode: 2018278, message: 'outside of allowed window' }),
    ).toBe('outside_window')
    expect(await code({ code: 190, message: 'Invalid OAuth access token' }, 401)).toBe(
      'invalid_credentials',
    )
    expect(await code({ code: 551, message: 'This person isn’t available right now.' })).toBe(
      'invalid_recipient',
    )
    expect(await code({ code: 100, error_subcode: 2018008, message: 'Failed to fetch' })).toBe(
      'unsupported',
    )
    expect(await code({ code: 2, message: 'Service temporarily unavailable' }, 503)).toBe(
      'upstream',
    )
  })
})

describe('fábrica de proveedores', () => {
  const env = {
    EVOLUTION_API_URL: undefined,
    EVOLUTION_API_KEY: undefined,
    META_GRAPH_VERSION: 'v21.0',
    META_MESSAGING_GRAPH_VERSION: 'v25.0',
    META_TEMPLATE_LANGUAGE: 'es',
    TWILIO_ACCOUNT_SID: undefined,
    TWILIO_AUTH_TOKEN: undefined,
  }
  it('sin credenciales → not_configured; con credenciales → proveedor con ventana', () => {
    const factory = createProviderFactory({ env, fetch: fakeFetch().fetch })
    for (const provider of ['instagram', 'messenger'] as const) {
      expect(() =>
        factory({ id: 'c', tenantId: 't', provider, externalId: null, credentials: null }),
      ).toThrow(ProviderError)
    }
    const igp = factory({
      id: 'c',
      tenantId: 't',
      provider: 'instagram',
      externalId: IG_ACCOUNT,
      credentials: { accessToken: 'x'.repeat(40), igUserId: IG_ACCOUNT },
    })
    expect(igp.kind).toBe('instagram')
    expect(igp.capabilities).toMatchObject({
      messagingWindow: true,
      groups: false,
      templates: false,
    })
  })
})

describe('Perfil con foto (User Profile API)', () => {
  const make = (platform: 'instagram' | 'messenger', reply: () => Response) => {
    const http = fakeFetch(() => reply())
    const p = createMetaMessagingProvider(
      {
        platform,
        host: platform === 'instagram' ? 'instagram' : 'facebook',
        accountId: platform === 'instagram' ? IG_ACCOUNT : PAGE_ID,
        accessToken: 'x'.repeat(40),
        graphVersion: 'v25.0',
      },
      http.fetch,
    )
    return { p, http }
  }

  it('Instagram: name,username,profile_pic en graph.instagram.com con el token de la cuenta', async () => {
    const pic = 'https://scontent.cdninstagram.com/v/p.jpg'
    const { p, http } = make('instagram', () =>
      jsonResponse({ name: 'Laura Gómez', username: 'laura.g', profile_pic: pic }),
    )
    expect(await p.contactProfile?.(IGSID)).toMatchObject({ name: 'Laura Gómez', pictureUrl: pic })
    expect(http.calls[0]?.url).toBe(
      `https://graph.instagram.com/v25.0/${IGSID}?fields=name,username,profile_pic`,
    )
    expect(http.calls[0]?.headers.authorization).toBe(`Bearer ${'x'.repeat(40)}`)
  })

  it('Messenger: first_name,last_name,profile_pic; sin foto → pictureUrl null', async () => {
    const { p, http } = make('messenger', () =>
      jsonResponse({ first_name: 'Pedro', last_name: 'Páez' }),
    )
    expect(await p.contactProfile?.(PSID)).toMatchObject({ name: 'Pedro Páez', pictureUrl: null })
    expect(http.calls[0]?.url).toBe(
      `https://graph.facebook.com/v25.0/${PSID}?fields=first_name,last_name,profile_pic`,
    )
  })

  it('sin permiso (error 4xx u objeto vacío) → unsupported; Graph caído → upstream', async () => {
    const denied = make('instagram', () =>
      jsonResponse({ error: { code: 230, message: 'User consent is required' } }, 400),
    )
    await expect(denied.p.contactProfile?.(IGSID)).rejects.toMatchObject({ code: 'unsupported' })
    const token = make('messenger', () =>
      jsonResponse({ error: { code: 190, message: 'Invalid OAuth access token' } }, 400),
    )
    await expect(token.p.contactProfile?.(PSID)).rejects.toMatchObject({ code: 'unsupported' })
    const empty = make('messenger', () => jsonResponse({}))
    await expect(empty.p.contactProfile?.(PSID)).rejects.toMatchObject({ code: 'unsupported' })
    const down = make('instagram', () => jsonResponse({ error: { code: 2 } }, 503))
    const err = await down.p.contactProfile?.(IGSID).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).code).toBe('upstream')
  })
})
