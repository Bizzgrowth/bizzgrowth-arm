import { describe, expect, it } from 'vitest'
import {
  conversationWindow,
  type WindowInput,
} from '../../../src/modules/messaging/conversation-window'

/* Regla única de la ventana de la respuesta humana (CANALES-Y-BANDEJA.md §6.4). */

const NOW = new Date('2026-11-23T15:00:00Z')
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000)
const w = (o: Partial<WindowInput>) =>
  conversationWindow(
    {
      channel: 'whatsapp',
      provider: 'evolution',
      lastInboundAt: hoursAgo(1),
      lastInboundProvider: 'evolution',
      reopenSentAt: null,
      ...o,
    },
    NOW,
  )

describe('conversationWindow', () => {
  it('< 24 h: texto libre; en las últimas 2 h la ventana está "por cerrarse"', () => {
    expect(w({})).toMatchObject({ state: 'open', action: 'reply' })
    expect(w({}).closesAt?.toISOString()).toBe('2026-11-24T14:00:00.000Z')
    expect(w({ lastInboundAt: hoursAgo(23) })).toMatchObject({ state: 'closing', action: 'reply' })
  })

  it('QR fuera de 24 h: un mensaje; ya enviado o sin entrante previo: esperar', () => {
    expect(w({ lastInboundAt: hoursAgo(30) })).toMatchObject({
      state: 'closed',
      action: 'reopen_text',
    })
    expect(w({ lastInboundAt: hoursAgo(30), reopenSentAt: hoursAgo(2) }).action).toBe('wait')
    expect(w({ lastInboundAt: null }).action).toBe('wait')
  })

  it('Meta/Twilio fuera de 24 h: solo la plantilla (también si el cliente nunca escribió)', () => {
    expect(w({ provider: 'meta', lastInboundAt: hoursAgo(30) }).action).toBe('reopen_template')
    expect(w({ provider: 'twilio', lastInboundAt: null }).action).toBe('reopen_template')
  })

  it('Meta no cuenta los entrantes que llegaron por QR', () => {
    expect(w({ provider: 'meta', lastInboundProvider: 'evolution' })).toMatchObject({
      state: 'closed',
      action: 'reopen_template',
    })
    expect(w({ provider: 'meta', lastInboundProvider: 'meta' }).action).toBe('reply')
  })

  it('Instagram/Messenger: 24 h libre, hasta 7 días solo una persona, luego cerrada', () => {
    const ig = (h: number) => w({ channel: 'instagram', lastInboundAt: hoursAgo(h) })
    expect(ig(2)).toMatchObject({ state: 'open', action: 'reply' })
    expect(ig(30)).toMatchObject({ state: 'closing', action: 'reply' })
    expect(ig(8 * 24)).toMatchObject({ state: 'closed', action: 'wait' })
  })
})
