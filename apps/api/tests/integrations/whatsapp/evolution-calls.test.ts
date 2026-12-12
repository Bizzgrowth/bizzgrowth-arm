import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createEvolutionProvider,
  EVOLUTION_WEBHOOK_EVENTS,
  parseEvolutionWebhook,
} from '../../../src/integrations/whatsapp/index'

/*
 * Llamadas a la línea por QR (Evolution 2.3.x): el webhook `CALL` (objeto `call` de
 * Baileys) y el rechazo con el ajuste `rejectCall` de la instancia sin pisar los demás ajustes.
 */

describe('webhook CALL', () => {
  it('se suscribe al evento y entrega la llamada (id, quién, estado)', () => {
    expect(EVOLUTION_WEBHOOK_EVENTS).toContain('CALL')
    const parsed = parseEvolutionWebhook({
      event: 'call',
      data: {
        id: 'C1',
        from: '573001110001@s.whatsapp.net',
        status: 'offer',
        isGroup: false,
        isVideo: true,
      },
    })
    expect(parsed.calls).toEqual([
      {
        id: 'C1',
        from: '573001110001@s.whatsapp.net',
        status: 'offer',
        isGroup: false,
        isVideo: true,
      },
    ])
    expect(parsed.messages).toEqual([])
  })

  it('sin id o sin quién llama no hay llamada; también llega en mayúscula (CALL)', () => {
    expect(parseEvolutionWebhook({ event: 'CALL', data: { status: 'offer' } }).calls).toEqual([])
    const lid = parseEvolutionWebhook({ event: 'CALL', data: [{ id: 'C2', chatId: '201@lid' }] })
    expect(lid.calls?.[0]).toMatchObject({ id: 'C2', from: '201@lid', status: 'offer' })
  })
})

describe('rechazo de llamadas en la instancia', () => {
  it('lee los ajustes y cambia SOLO rejectCall (msgCall vacío)', async () => {
    const f = fakeFetch((req) =>
      req.url.endsWith('/settings/find/inmo-a')
        ? jsonResponse({
            rejectCall: false,
            groupsIgnore: false,
            alwaysOnline: true,
            readMessages: false,
          })
        : req.url.endsWith('/settings/set/inmo-a')
          ? jsonResponse({ settings: {} }, 201)
          : null,
    )
    const p = createEvolutionProvider(
      { apiUrl: 'http://evo.test', apiKey: 'k', instanceName: 'inmo-a' },
      f.fetch,
    )
    await p.setCallRejection?.(true)
    const set = f.calls.find((c) => c.url.endsWith('/settings/set/inmo-a'))
    expect(set?.method).toBe('POST')
    expect(set?.json).toEqual({
      groupsIgnore: false,
      alwaysOnline: true,
      readMessages: false,
      readStatus: false,
      syncFullHistory: false,
      rejectCall: true,
      msgCall: '',
    })
  })
})
