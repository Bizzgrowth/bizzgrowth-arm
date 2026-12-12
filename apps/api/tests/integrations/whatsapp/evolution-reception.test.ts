import { describe, expect, it } from 'vitest'
import { fakeFetch, jsonResponse } from '../../../src/integrations/testing'
import {
  createEvolutionProvider,
  evolutionReceptionEvidence,
  parseEvolutionWebhook,
} from '../../../src/integrations/whatsapp'

/*
 * qué eventos de Evolution prueban que la sesión RECIBE (los que faltaron en el incidente
 * ) y el reinicio de la instancia sin cerrar la sesión.
 */

const jid = '573001110000@s.whatsapp.net'
const evidence = (body: Record<string, unknown>) =>
  evolutionReceptionEvidence(body, parseEvolutionWebhook(body))

describe('evolutionReceptionEvidence', () => {
  it('cuentan: mensaje de un cliente, confirmaciones, presencia y borrado del cliente', () => {
    expect(
      evidence({
        event: 'messages.upsert',
        data: {
          key: { remoteJid: jid, id: 'A1', fromMe: false },
          message: { conversation: 'hola' },
        },
      }),
    ).toBe(true)
    for (const status of ['SERVER_ACK', 'DELIVERY_ACK', 'READ']) {
      expect(
        evidence({
          event: 'MESSAGES_UPDATE',
          data: { keyId: 'B1', remoteJid: jid, fromMe: true, status },
        }),
      ).toBe(true)
    }
    expect(
      evidence({
        event: 'presence.update',
        data: { id: jid, presences: { [jid]: { lastKnownPresence: 'composing' } } },
      }),
    ).toBe(true)
    expect(
      evidence({
        event: 'messages.delete',
        data: { key: { remoteJid: jid, id: 'C1', fromMe: false } },
      }),
    ).toBe(true)
  })

  it('no cuentan: SEND_MESSAGE, ecos propios, estado de la conexión, QR ni estados desconocidos', () => {
    expect(evidence({ event: 'send.message', data: { key: { id: 'D1', fromMe: true } } })).toBe(
      false,
    )
    expect(
      evidence({
        event: 'messages.upsert',
        data: { key: { remoteJid: jid, id: 'E1', fromMe: true }, message: { conversation: 'eco' } },
      }),
    ).toBe(false)
    expect(evidence({ event: 'connection.update', data: { state: 'open' } })).toBe(false)
    expect(evidence({ event: 'qrcode.updated', data: { qrcode: { base64: 'QR' } } })).toBe(false)
    expect(evidence({ event: 'messages.update', data: { keyId: 'F1', status: 'PENDING' } })).toBe(
      false,
    )
    expect(evidence({ data: {} })).toBe(false)
  })
})

describe('restart (Evolution)', () => {
  it('POST /instance/restart/<instancia> con el token de la instancia', async () => {
    const f = fakeFetch(() => jsonResponse({ instance: { state: 'open' } }))
    const p = createEvolutionProvider(
      {
        apiUrl: 'http://evo.test',
        apiKey: 'clave-global',
        instanceName: 'inmo-a',
        instanceToken: 'tok-a',
        opsWithInstanceToken: true,
      },
      f.fetch,
    )
    await p.restart?.()
    expect(f.calls[0]).toMatchObject({
      method: 'POST',
      url: 'http://evo.test/instance/restart/inmo-a',
      headers: { apikey: 'tok-a' },
    })
  })

  it('un error del servidor llega como ProviderError (la vigilancia avisa igual)', async () => {
    const f = fakeFetch(() => jsonResponse({ error: 'no' }, 500))
    const p = createEvolutionProvider(
      { apiUrl: 'http://evo.test', apiKey: 'k', instanceName: 'inmo-a' },
      f.fetch,
    )
    await expect(p.restart?.()).rejects.toThrow('Evolution API 500')
  })
})
