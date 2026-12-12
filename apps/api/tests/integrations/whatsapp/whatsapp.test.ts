import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createEvolutionProvider,
  createMetaProvider,
  createProviderFactory,
  createTwilioProvider,
  EVOLUTION_SECRET_HEADER,
  evolutionAddress,
  ProviderError,
  parseEvolutionWebhook,
  parseMetaWebhook,
  parseOwnerReply,
  parseTwilioWebhook,
  phoneFromJid,
  signMetaBody,
  templates,
  toE164,
  twilioSignature,
  verifyMetaSignature,
  verifyTwilioSignature,
} from '../../../src/integrations/whatsapp/index'

const APPT = '11111111-2222-4333-8444-555555555555'

describe('utilidades de teléfono', () => {
  it('normaliza JIDs, @lid y whatsapp:+', () => {
    expect(phoneFromJid('573001234567@s.whatsapp.net')).toBe('+573001234567')
    // un JID @lid NO es un teléfono (nunca más `+lid…`).
    expect(phoneFromJid('987654@lid')).toBeNull()
    expect(phoneFromJid('12036@g.us')).toBeNull()
    expect(toE164('whatsapp:+573001234567')).toBe('+573001234567')
    expect(evolutionAddress('+573001234567')).toBe('573001234567')
    expect(evolutionAddress('+lid987654')).toBe('987654@lid')
  })
})

describe('plantillas y respuestas de propietario', () => {
  it('cita_visita_propietario lleva 6 parámetros y 3 botones con payload action:id', () => {
    const t = templates.citaVisitaPropietario({
      propertyTitle: 'Casa',
      address: 'Calle 1',
      when: 'lunes',
      clientName: 'Ana',
      clientPhone: '+57300',
      notes: '',
      appointmentId: APPT,
    })
    expect(t.params).toHaveLength(6)
    expect(t.buttons?.map((b) => b.payload)).toEqual([
      `confirm:${APPT}`,
      `reschedule:${APPT}`,
      `unavailable:${APPT}`,
    ])
    expect(t.fallbackText).toContain('Confirmar visita')
  })

  it('interpreta payload y texto del botón', () => {
    expect(parseOwnerReply(`reschedule:${APPT}`, '')).toEqual({
      action: 'reschedule',
      appointmentId: APPT,
    })
    expect(parseOwnerReply(null, 'Ya no disponible')).toEqual({
      action: 'unavailable',
      appointmentId: null,
    })
    expect(parseOwnerReply(null, 'hola')).toBeNull()
  })
})

describe('Evolution API', () => {
  const evo = (
    routes: Parameters<typeof fakeFetch>,
    extra: Partial<Parameters<typeof createEvolutionProvider>[0]> = {},
  ) => {
    const f = fakeFetch(...routes)
    const p = createEvolutionProvider(
      { apiUrl: 'http://evo.test', apiKey: 'clave-global', instanceName: 'inmo-a', ...extra },
      f.fetch,
    )
    return { p, calls: f.calls }
  }

  it('sendText usa apikey y número en dígitos', async () => {
    const { p, calls } = evo([() => jsonResponse({ key: { id: 'ABC' } }, 201)])
    const r = await p.sendText('+573001234567', 'hola')
    expect(r.messageId).toBe('ABC')
    expect(calls[0]?.url).toBe('http://evo.test/message/sendText/inmo-a')
    expect(calls[0]?.headers.apikey).toBe('clave-global')
    expect(calls[0]?.json).toMatchObject({ number: '573001234567', text: 'hola' })
  })

  it('sendMedia descarga y envía base64 sin caption', async () => {
    const { p, calls } = evo([() => jsonResponse({ key: { id: 'M1' } })], {
      loadMedia: async () => ({ data: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }),
    })
    await p.sendMedia('+573001234567', { url: '/media/a.png', type: 'image' })
    expect(calls[0]?.json).toMatchObject({
      mediatype: 'image',
      mimetype: 'image/png',
      media: 'AQID',
      caption: '',
    })
  })

  it('connect crea la instancia con el webhook UNA vez (apikey + secreto) y devuelve QR', async () => {
    const { p, calls } = evo(
      [
        (r) =>
          r.url.endsWith('/instance/create')
            ? jsonResponse({ qrcode: { base64: 'QRDATA' } }, 201)
            : null,
        (r) =>
          r.url.includes('/connectionState/')
            ? jsonResponse({ instance: { state: 'connecting' } })
            : null,
      ],
      { webhookUrl: 'https://api.test/webhooks/whatsapp/evolution/c1', webhookSecret: 'sec' },
    )
    const s = await p.connect()
    expect(s.status).toBe('connecting')
    expect(s.qrCode).toBe('data:image/png;base64,QRDATA')
    const create = calls.find((c) => c.url.endsWith('/instance/create'))
    expect(create?.json).toMatchObject({
      instanceName: 'inmo-a',
      webhook: {
        url: 'https://api.test/webhooks/whatsapp/evolution/c1',
        headers: { apikey: 'clave-global', [EVOLUTION_SECRET_HEADER]: 'sec' },
      },
    })
    expect(calls.filter((c) => c.url.includes('/webhook/set'))).toHaveLength(0)
  })

  it('si la instancia ya existe fija el webhook una sola vez', async () => {
    const { p, calls } = evo(
      [
        (r) =>
          r.url.endsWith('/instance/create')
            ? jsonResponse({ response: { message: ['already in use'] } }, 403)
            : null,
        (r) => (r.url.includes('/webhook/set') ? jsonResponse({}) : null),
        (r) =>
          r.url.includes('/connectionState/')
            ? jsonResponse({ instance: { state: 'open' } })
            : null,
        (r) =>
          r.url.includes('/fetchInstances')
            ? jsonResponse([{ ownerJid: '573009998877@s.whatsapp.net' }])
            : null,
      ],
      { webhookUrl: 'https://x/w', webhookSecret: 's' },
    )
    const s = await p.connect()
    expect(s.status).toBe('connected')
    expect(s.phoneNumber).toBe('+573009998877')
    expect(calls.filter((c) => c.url.includes('/webhook/set'))).toHaveLength(1)
  })

  it('401 del servidor → invalid_credentials', async () => {
    const { p } = evo([() => jsonResponse({ error: 'no' }, 401)])
    await expect(p.sendText('+573001234567', 'x')).rejects.toMatchObject({
      code: 'invalid_credentials',
    })
  })

  it('grupo usa JID @g.us', async () => {
    const { p, calls } = evo([() => jsonResponse({ key: { id: 'G' } })])
    await p.sendToGroup('120363000@g.us', 'hola grupo')
    expect(calls[0]?.json).toMatchObject({ number: '120363000@g.us' })
  })

  const upsert = (data: Record<string, unknown>) => ({
    event: 'messages.upsert',
    instance: 'inmo-a',
    data,
  })

  it('parseInbound: texto, imagen, audio, botón, grupo, fromMe, @lid', () => {
    const text = parseEvolutionWebhook(
      upsert({
        key: { remoteJid: '573001112233@s.whatsapp.net', fromMe: false, id: 'T1' },
        pushName: 'Ana',
        message: { conversation: 'Hola' },
        messageType: 'conversation',
        messageTimestamp: 1_790_000_000,
      }),
    ).messages[0]
    expect(text).toMatchObject({
      from: '+573001112233',
      type: 'text',
      text: 'Hola',
      senderName: 'Ana',
      fromMe: false,
      isGroup: false,
    })

    const img = parseEvolutionWebhook(
      upsert({
        key: { remoteJid: '573001112233@s.whatsapp.net', id: 'I1' },
        message: { imageMessage: { caption: 'esta', mimetype: 'image/jpeg' } },
        messageType: 'imageMessage',
      }),
    ).messages[0]
    expect(img).toMatchObject({
      type: 'image',
      text: 'esta',
      mediaRef: { id: 'I1', mimeType: 'image/jpeg' },
    })

    const audio = parseEvolutionWebhook(
      upsert({
        key: { remoteJid: '573001112233@s.whatsapp.net', id: 'A1' },
        message: { audioMessage: { ptt: true, mimetype: 'audio/ogg; codecs=opus' } },
        messageType: 'audioMessage',
      }),
    ).messages[0]
    expect(audio).toMatchObject({ type: 'audio', mediaRef: { voice: true } })

    const btn = parseEvolutionWebhook(
      upsert({
        key: { remoteJid: '573001112233@s.whatsapp.net', id: 'B1' },
        message: {
          templateButtonReplyMessage: {
            selectedId: `confirm:${APPT}`,
            selectedDisplayText: 'Confirmar visita',
          },
        },
      }),
    ).messages[0]
    expect(btn).toMatchObject({
      type: 'button',
      buttonPayload: `confirm:${APPT}`,
      text: 'Confirmar visita',
    })

    const group = parseEvolutionWebhook(
      upsert({
        key: { remoteJid: '120363@g.us', participant: '573005556677@s.whatsapp.net', id: 'G1' },
        message: { conversation: 'hola' },
      }),
    ).messages[0]
    expect(group).toMatchObject({ isGroup: true, from: '+573005556677' })

    const own = parseEvolutionWebhook(
      upsert({
        key: { remoteJid: '573001112233@s.whatsapp.net', fromMe: true, id: 'F1' },
        message: { conversation: '#ia off' },
      }),
    ).messages[0]
    expect(own).toMatchObject({ fromMe: true, text: '#ia off' })

    const lid = parseEvolutionWebhook(
      upsert({ key: { remoteJid: '445566@lid', id: 'L1' }, message: { conversation: 'x' } }),
    ).messages[0]
    expect(lid).toMatchObject({
      from: '445566@lid',
      replyTo: '445566@lid',
      waIdentity: { phone: null, lid: '445566', bsuid: null },
    })
  })

  it('eventos de estado: CONNECTION_UPDATE y QRCODE_UPDATED', () => {
    expect(
      parseEvolutionWebhook({
        event: 'CONNECTION_UPDATE',
        data: { state: 'open', wuid: '573001234567@s.whatsapp.net' },
      }).events,
    ).toEqual([{ kind: 'connection', status: 'connected', phoneNumber: '+573001234567' }])
    expect(
      parseEvolutionWebhook({
        event: 'qrcode.updated',
        data: { qrcode: { base64: 'data:image/png;base64,Q' } },
      }).events,
    ).toEqual([{ kind: 'qrcode', qrCode: 'data:image/png;base64,Q' }])
  })
})

describe('Meta Cloud API', () => {
  const meta = (routes: Parameters<typeof fakeFetch>) => {
    const f = fakeFetch(...routes)
    const p = createMetaProvider(
      {
        phoneNumberId: '1234567',
        accessToken: 'tok'.repeat(10),
        graphVersion: 'v21.0',
        templateLanguage: 'es',
      },
      f.fetch,
    )
    return { p, calls: f.calls }
  }

  it('plantilla con botones quick reply y payload por índice', async () => {
    const { p, calls } = meta([() => jsonResponse({ messages: [{ id: 'wamid.X' }] })])
    const t = templates.citaVisitaPropietario({
      propertyTitle: 'Casa',
      address: 'C',
      when: 'w',
      clientName: 'A',
      clientPhone: 'p',
      notes: 'n',
      appointmentId: APPT,
    })
    const r = await p.sendTemplate('+573001234567', t)
    expect(r.messageId).toBe('wamid.X')
    expect(calls[0]?.url).toBe('https://graph.facebook.com/v21.0/1234567/messages')
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${'tok'.repeat(10)}`)
    const body = calls[0]?.json as {
      to: string
      template: {
        name: string
        components: { type: string; index?: string; parameters: { payload?: string }[] }[]
      }
    }
    expect(body.to).toBe('573001234567')
    expect(body.template.name).toBe('cita_visita_propietario')
    const buttons = body.template.components.filter((c) => c.type === 'button')
    expect(buttons.map((b) => [b.index, b.parameters[0]?.payload])).toEqual([
      ['0', `confirm:${APPT}`],
      ['1', `reschedule:${APPT}`],
      ['2', `unavailable:${APPT}`],
    ])
  })

  it('texto y media por enlace; grupos no soportados', async () => {
    const { p, calls } = meta([() => jsonResponse({ messages: [{ id: 'w' }] })])
    await p.sendText('+573001234567', 'hola')
    await p.sendMedia('+573001234567', { url: 'https://cdn/x.jpg', type: 'image' })
    expect(calls[0]?.json).toMatchObject({ type: 'text', text: { body: 'hola' } })
    expect(calls[1]?.json).toMatchObject({ type: 'image', image: { link: 'https://cdn/x.jpg' } })
    await expect(p.sendToGroup('x', 'y')).rejects.toBeInstanceOf(ProviderError)
  })

  it('descarga multimedia por id (2 pasos con token)', async () => {
    const { p, calls } = meta([
      (r) =>
        r.url.endsWith('/MEDIA1')
          ? jsonResponse({ url: 'https://lookaside.test/f', mime_type: 'audio/ogg' })
          : null,
      (r) => (r.url === 'https://lookaside.test/f' ? new Response(new Uint8Array([9, 9])) : null),
    ])
    const file = await p.downloadMedia({ id: 'MEDIA1' })
    expect(file.mimeType).toBe('audio/ogg')
    expect([...file.data]).toEqual([9, 9])
    expect(calls[1]?.headers.authorization).toContain('Bearer')
  })

  it('firma X-Hub-Signature-256 válida e inválida', () => {
    const raw = JSON.stringify({ a: 1 })
    const sig = signMetaBody(raw, 'secreto-app')
    expect(verifyMetaSignature(raw, sig, 'secreto-app')).toBe(true)
    expect(verifyMetaSignature(raw, sig, 'otro')).toBe(false)
    expect(verifyMetaSignature(`${raw} `, sig, 'secreto-app')).toBe(false)
    expect(verifyMetaSignature(raw, undefined, 'secreto-app')).toBe(false)
    expect(verifyMetaSignature(raw, 'sha256=zz', 'secreto-app')).toBe(false)
  })

  it('parseInbound: texto, imagen, audio, botón, interactivo', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '1234567' },
                contacts: [{ wa_id: '573001112233', profile: { name: 'Ana' } }],
                messages: [
                  {
                    from: '573001112233',
                    id: 'm1',
                    timestamp: '1790000000',
                    type: 'text',
                    text: { body: 'Hola' },
                  },
                  {
                    from: '573001112233',
                    id: 'm2',
                    type: 'image',
                    image: { id: 'IMG', mime_type: 'image/jpeg', caption: 'foto' },
                  },
                  {
                    from: '573001112233',
                    id: 'm3',
                    type: 'audio',
                    audio: { id: 'AUD', mime_type: 'audio/ogg', voice: true },
                  },
                  {
                    from: '573001112233',
                    id: 'm4',
                    type: 'button',
                    button: { text: 'Reprogramar', payload: `reschedule:${APPT}` },
                  },
                  {
                    from: '573001112233',
                    id: 'm5',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: { id: `confirm:${APPT}`, title: 'Confirmar visita' },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    const out = parseMetaWebhook(body)
    expect(out.phoneNumberIds).toEqual(['1234567'])
    expect(out.messages.map((m) => m.type)).toEqual(['text', 'image', 'audio', 'button', 'button'])
    expect(out.messages[0]).toMatchObject({
      from: '+573001112233',
      senderName: 'Ana',
      text: 'Hola',
      isGroup: false,
      fromMe: false,
    })
    expect(out.messages[1]?.mediaRef).toMatchObject({ id: 'IMG', caption: 'foto' })
    expect(out.messages[3]?.buttonPayload).toBe(`reschedule:${APPT}`)
    expect(out.messages[4]?.buttonPayload).toBe(`confirm:${APPT}`)
  })

  it('SEC-13: con filtro, cada cambio se evalúa por separado (lote mixto)', () => {
    const change = (pnid: string | null, id: string) => ({
      value: {
        ...(pnid ? { metadata: { phone_number_id: pnid } } : {}),
        messages: [{ from: '573001112233', id, type: 'text', text: { body: id } }],
      },
    })
    const body = {
      entry: [
        { changes: [change('1111111', 'propio-1'), change('2222222', 'ajeno')] },
        { changes: [change(null, 'sin-metadata'), change('1111111', 'propio-2')] },
      ],
    }
    const out = parseMetaWebhook(body, { phoneNumberId: '1111111' })
    expect(out.messages.map((m) => m.messageId)).toEqual(['propio-1', 'propio-2'])
    expect(out.rejectedChanges).toBe(2)
    // Canal sin número conocido: no se acepta nada.
    expect(parseMetaWebhook(body, { phoneNumberId: null }).messages).toEqual([])
    // Sin filtro (solo el parser): todo.
    expect(parseMetaWebhook(body).messages).toHaveLength(4)
  })
})

describe('Twilio', () => {
  const SID = `AC${'a'.repeat(32)}`
  it('envía formulario con From/To whatsapp: y ContentSid si hay mapeo', async () => {
    const f = fakeFetch(() => jsonResponse({ sid: 'SM1' }, 201))
    const p = createTwilioProvider(
      {
        accountSid: SID,
        authToken: 't'.repeat(32),
        fromNumber: '+14155238886',
        contentSids: { recordatorio_1h: `HX${'b'.repeat(32)}` },
      },
      f.fetch,
    )
    await p.sendText('+573001234567', 'hola')
    const form = new URLSearchParams(f.calls[0]?.body)
    expect(f.calls[0]?.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`)
    expect(form.get('From')).toBe('whatsapp:+14155238886')
    expect(form.get('To')).toBe('whatsapp:+573001234567')
    expect(f.calls[0]?.headers.authorization).toMatch(/^Basic /)
    await p.sendTemplate(
      '+573001234567',
      templates.recordatorio('final', {
        clientName: 'A',
        propertyTitle: 'P',
        when: 'w',
        address: 'd',
      }),
    )
    const tform = new URLSearchParams(f.calls[1]?.body)
    expect(tform.get('ContentSid')).toBe(`HX${'b'.repeat(32)}`)
    expect(JSON.parse(tform.get('ContentVariables') ?? '{}')).toEqual({
      '1': 'A',
      '2': 'P',
      '3': 'w',
      '4': 'd',
    })
    // Sin Content SID → texto equivalente.
    await p.sendTemplate(
      '+573001234567',
      templates.citaCancelada({
        propertyTitle: 'P',
        when: 'w',
        clientName: 'A',
        clientPhone: 'x',
        reason: 'r',
      }),
    )
    expect(new URLSearchParams(f.calls[2]?.body).get('Body')).toContain('Cita cancelada')
  })

  it('firma X-Twilio-Signature válida e inválida', () => {
    const url = 'https://api.test/webhooks/whatsapp/twilio/c1'
    const params = { From: 'whatsapp:+573001112233', Body: 'Hola', MessageSid: 'SM1' }
    const sig = twilioSignature('token-secreto', url, params)
    expect(verifyTwilioSignature('token-secreto', sig, url, params)).toBe(true)
    expect(verifyTwilioSignature('token-secreto', sig, url, { ...params, Body: 'otro' })).toBe(
      false,
    )
    expect(verifyTwilioSignature('otro', sig, url, params)).toBe(false)
    expect(verifyTwilioSignature('token-secreto', null, url, params)).toBe(false)
  })

  it('parseInbound: texto, imagen, botón', () => {
    expect(
      parseTwilioWebhook({
        MessageSid: 'S1',
        From: 'whatsapp:+573001112233',
        Body: 'Hola',
        ProfileName: 'Ana',
      }).messages[0],
    ).toMatchObject({
      from: '+573001112233',
      type: 'text',
      senderName: 'Ana',
    })
    expect(
      parseTwilioWebhook({
        MessageSid: 'S2',
        From: 'whatsapp:+573001112233',
        NumMedia: '1',
        MediaUrl0: 'https://api.twilio.com/m/1',
        MediaContentType0: 'image/jpeg',
      }).messages[0],
    ).toMatchObject({ type: 'image', mediaRef: { id: 'https://api.twilio.com/m/1' } })
    expect(
      parseTwilioWebhook({
        MessageSid: 'S3',
        From: 'whatsapp:+573001112233',
        ButtonPayload: `confirm:${APPT}`,
        ButtonText: 'Confirmar visita',
      }).messages[0],
    ).toMatchObject({
      type: 'button',
      buttonPayload: `confirm:${APPT}`,
    })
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
  const factory = createProviderFactory({ env, fetch: fakeFetch().fetch })
  it('sin credenciales → not_configured (no rompe)', () => {
    for (const provider of ['evolution', 'meta', 'twilio'] as const) {
      expect(() =>
        factory({ id: 'c', tenantId: 't', provider, externalId: 'x', credentials: null }),
      ).toThrow(ProviderError)
    }
  })
})
