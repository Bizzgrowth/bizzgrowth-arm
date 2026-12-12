import { describe, expect, it } from 'vitest'
import {
  COPILOT_PERSON_LEVEL_LABELS,
  COPILOT_PERSON_LEVELS,
  copilotHistoryChatSchema,
  copilotHistoryEntrySchema,
} from '../src'

/*
 * Contratos de la Bandeja › Copiloto como un chat: persona (celular ENMASCARADO), tipo y
 * multimedia de cada mensaje (formato de la Bandeja), propuesta como tarjeta y la traza de la IA
 * (la misma de los chats de clientes), también la de un pedido descartado por el filtro.
 */

const ID = '0d9c6b8e-2a51-4c1e-9f3a-5b2f7d1e8a01'
const AT = '2026-12-05T15:00:00.000Z'
const person = {
  memberId: ID,
  name: 'Laura',
  phone: '+57••••••01',
  level: 'edit',
  status: 'authorized',
  connected: true,
  user: { name: 'Laura Gómez', avatarUrl: null },
}
const trace = {
  id: ID,
  outcome: 'replied',
  reason: null,
  durationMs: 3200,
  steps: [
    { tool: 'Consultó la IA', step: null, ok: true, ms: 2000, summary: 'modelo · 100 tokens' },
  ],
  reasoning: null,
  createdAt: AT,
}

describe('vista del copiloto', () => {
  it('cada nivel tiene su texto', () => {
    for (const l of COPILOT_PERSON_LEVELS) expect(COPILOT_PERSON_LEVEL_LABELS[l]).toBeTruthy()
  })

  it('la fila del chat directo trae a la persona y el tipo de lo último', () => {
    const chat = copilotHistoryChatSchema.parse({
      chat: `directo:${ID}`,
      kind: 'direct',
      title: 'Laura',
      people: ['Laura'],
      lastAt: AT,
      lastText: null,
      lastFrom: 'team',
      requests: 1,
      pending: 0,
      person,
      lastKind: 'voice',
    })
    expect(chat.person?.phone).toBe('+57••••••01')
    expect(copilotHistoryChatSchema.safeParse({ ...chat, lastKind: 'sticker' }).success).toBe(false)
    // el video para estados del copiloto sí es un tipo.
    expect(copilotHistoryChatSchema.safeParse({ ...chat, lastKind: 'video' }).success).toBe(true)
  })

  it('nota de voz con su transcripción y su traza', () => {
    const entry = copilotHistoryEntrySchema.parse({
      type: 'message',
      id: ID,
      at: AT,
      direction: 'in',
      who: 'Laura',
      text: 'sube el precio',
      ignored: false,
      hasMedia: true,
      kind: 'voice',
      author: person,
      media: {
        url: '/media/t/whatsapp/a.ogg?exp=1&sig=x',
        mime: 'audio/ogg',
        size: 100,
        name: null,
        width: null,
        height: null,
        durationMs: null,
        previewUrl: null,
        thumbUrl: null,
        posterUrl: null,
        playUrl: null,
        waveform: null,
        animated: false,
        voice: true,
        caption: null,
        transcript: 'sube el precio',
        status: 'ready',
      },
      photo: null,
      property: null,
      trace,
    })
    expect(entry.type === 'message' && entry.media?.transcript).toBe('sube el precio')
  })

  it('propuesta como tarjeta: cambios, apartamento, fotos y quién confirmó', () => {
    const entry = copilotHistoryEntrySchema.parse({
      type: 'proposal',
      id: ID,
      at: AT,
      kind: 'add_photos',
      who: 'Laura',
      summary: null,
      state: 'applied',
      result: 'Fotos agregadas: 1',
      resolvedAt: AT,
      expiresAt: AT,
      author: person,
      ops: [
        {
          kind: 'add_photos',
          title: 'Fotos del Apto 406',
          changes: [{ label: 'Precio', before: '$1', after: '$2' }],
          lines: [],
          property: { id: ID, title: 'Apto 406' },
          photos: [{ n: 1, role: 'add', url: '/media/x.webp', thumbUrl: null, state: 'saved' }],
        },
      ],
      confirmedBy: 'Laura',
      confirmedAt: AT,
    })
    expect(entry.type === 'proposal' && entry.ops[0]?.photos[0]?.state).toBe('saved')
  })

  it('pedido descartado por el filtro: solo su traza (sin respuesta)', () => {
    const entry = copilotHistoryEntrySchema.parse({
      type: 'trace',
      id: ID,
      at: AT,
      author: person,
      trace: { ...trace, outcome: 'no_reply', reason: 'Descartado: sin permisos' },
    })
    expect(entry.type).toBe('trace')
  })
})
