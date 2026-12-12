import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createEvolutionProvider,
  createMetaProvider,
  parseMetaWebhook,
} from '../../../src/integrations/whatsapp/index'

/*
 * Mensajes con opciones en los proveedores. Meta Cloud API: botones de respuesta (≤ 3) y
 * listas (4–10) por `POST /{pnid}/messages` `type: interactive`; la respuesta del cliente llega
 * como `interactive.button_reply` / `interactive.list_reply` con `context.id` = el menú. Fixtures
 * con la forma de la documentación oficial (interactive-reply-buttons-messages y
 * interactive-list-messages,). Evolution (QR) NO tiene `sendOptions`.
 */

const meta = () => {
  const f = fakeFetch(() => jsonResponse({ messages: [{ id: 'wamid.MENU' }] }))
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

describe('Meta: envío de opciones', () => {
  it('3 opciones = botones de respuesta con sus ids', async () => {
    const { p, calls } = meta()
    const r = await p.sendOptions?.('+573001234567', {
      body: '¿Qué te gustaría hacer?',
      options: [
        { id: 'menu:schedule_visit', title: 'Agendar visita' },
        { id: 'menu:more_photos', title: 'Ver más fotos' },
        { id: 'menu:talk_to_advisor', title: 'Hablar con un asesor' },
      ],
      footer: 'Bizzgrowth ARM',
    })
    expect(r?.messageId).toBe('wamid.MENU')
    expect(calls[0]?.json).toMatchObject({
      messaging_product: 'whatsapp',
      to: '573001234567',
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: '¿Qué te gustaría hacer?' },
        footer: { text: 'Bizzgrowth ARM' },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'menu:schedule_visit', title: 'Agendar visita' } },
            { type: 'reply', reply: { id: 'menu:more_photos', title: 'Ver más fotos' } },
            { type: 'reply', reply: { id: 'menu:talk_to_advisor', title: 'Hablar con un asesor' } },
          ],
        },
      },
    })
  })

  it('5 opciones = lista con el botón «Ver opciones» y títulos ≤ 24', async () => {
    const { p, calls } = meta()
    await p.sendOptions?.('+573001234567', {
      body: '¿Cuál te interesa?',
      button: 'Ver opciones',
      options: Array.from({ length: 5 }, (_, i) => ({
        id: `menu:prop:0000000${i}-0000-4000-8000-000000000000`,
        title: `Apartamento ${300 + i} Edificio Mirador del Parque`,
        description: 'Chía · 3 habitaciones · 2 baños · 73 m²',
      })),
    })
    const body = calls[0]?.json as {
      interactive: {
        type: string
        action: { button: string; sections: { rows: { id: string; title: string }[] }[] }
      }
    }
    expect(body.interactive.type).toBe('list')
    expect(body.interactive.action.button).toBe('Ver opciones')
    const rows = body.interactive.action.sections[0]?.rows ?? []
    expect(rows).toHaveLength(5)
    for (const r of rows) expect([...r.title].length).toBeLessThanOrEqual(24)
    expect(rows[0]?.id).toBe('menu:prop:00000000-0000-4000-8000-000000000000')
  })

  it('Evolution (QR) no ofrece botones: el pipeline manda el menú numerado', () => {
    const p = createEvolutionProvider(
      { apiUrl: 'http://evo.test', apiKey: 'clave-global', instanceName: 'inmo-a' },
      fakeFetch().fetch,
    )
    expect(p.sendOptions).toBeUndefined()
  })
})

const webhook = (message: Record<string, unknown>) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '15550783881', phone_number_id: '1234567' },
            contacts: [{ profile: { name: 'Cliente' }, wa_id: '16505551234' }],
            messages: [
              { from: '16505551234', id: 'wamid.REPLY', timestamp: '1764950000', ...message },
            ],
          },
        },
      ],
    },
  ],
})

describe('Meta: respuesta del cliente (webhook)', () => {
  it('button_reply → id del botón, su título y el menú citado', () => {
    const out = parseMetaWebhook(
      webhook({
        context: { from: '15550783881', id: 'wamid.MENU' },
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'menu:more_photos', title: 'Ver más fotos' },
        },
      }),
    )
    expect(out.messages[0]).toMatchObject({
      type: 'button',
      text: 'Ver más fotos',
      buttonPayload: 'menu:more_photos',
      quotedId: 'wamid.MENU',
    })
  })

  it('list_reply → id de la fila y su título', () => {
    const out = parseMetaWebhook(
      webhook({
        context: { from: '15550783881', id: 'wamid.MENU' },
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: {
            id: 'menu:slot:2026-12-09T10:00:00-05:00',
            title: 'mar 9 dic, 10:00 a. m.',
            description: 'Visita de 1 hora',
          },
        },
      }),
    )
    expect(out.messages[0]).toMatchObject({
      type: 'button',
      text: 'mar 9 dic, 10:00 a. m.',
      buttonPayload: 'menu:slot:2026-12-09T10:00:00-05:00',
      quotedId: 'wamid.MENU',
    })
  })
})
