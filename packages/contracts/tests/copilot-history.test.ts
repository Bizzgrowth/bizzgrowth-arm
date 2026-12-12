import { describe, expect, it } from 'vitest'
import {
  API_ROUTE_POLICIES,
  COPILOT_ACTION_KIND_LABELS,
  COPILOT_ACTION_KINDS,
  COPILOT_PROPOSAL_STATE_LABELS,
  COPILOT_PROPOSAL_STATES,
  copilotChatKeySchema,
  copilotHistoryEntrySchema,
  copilotHistoryQuerySchema,
  messageListQuerySchema,
  messagePageSchema,
} from '../src'

/*
 * Contratos del hilo del contacto (`thread=contact` + conversaciones para el separador) y del
 * historial del copiloto en la Bandeja (solo lectura, solo administradores).
 */

describe('hilo del contacto (un chat por persona)', () => {
  it('acepta thread=contact y nada más', () => {
    expect(messageListQuerySchema.parse({ thread: 'contact' }).thread).toBe('contact')
    expect(messageListQuerySchema.parse({}).thread).toBeUndefined()
    expect(messageListQuerySchema.safeParse({ thread: 'lead' }).success).toBe(false)
  })

  it('la página puede traer las conversaciones del hilo', () => {
    const page = messagePageSchema.parse({
      items: [],
      nextBefore: null,
      conversations: [
        {
          id: '0d9c6b8e-2a51-4c1e-9f3a-5b2f7d1e8a01',
          status: 'closed',
          startedAt: '2026-11-29T15:00:00.000Z',
          endedAt: '2026-11-30T15:00:00.000Z',
        },
      ],
    })
    expect(page.conversations?.[0]?.status).toBe('closed')
    // Sin `thread` la respuesta sigue igual que antes.
    expect(messagePageSchema.parse({ items: [], nextBefore: null }).conversations).toBeUndefined()
  })
})

describe('historial del copiloto', () => {
  it('la clave del chat acepta grupos y chats directos, y rechaza lo demás', () => {
    expect(copilotChatKeySchema.safeParse('120363000000000501@g.us').success).toBe(true)
    expect(
      copilotChatKeySchema.safeParse('directo:0d9c6b8e-2a51-4c1e-9f3a-5b2f7d1e8a01').success,
    ).toBe(true)
    expect(copilotChatKeySchema.safeParse('chat inválido!').success).toBe(false)
    expect(copilotHistoryQuerySchema.safeParse({}).success).toBe(false)
    expect(copilotHistoryQuerySchema.parse({ chat: 'x@g.us' }).limit).toBe(100)
  })

  it('cada estado de propuesta y cada acción tiene su texto', () => {
    for (const s of COPILOT_PROPOSAL_STATES) expect(COPILOT_PROPOSAL_STATE_LABELS[s]).toBeTruthy()
    for (const k of COPILOT_ACTION_KINDS) expect(COPILOT_ACTION_KIND_LABELS[k]).toBeTruthy()
  })

  it('un intento ignorado no lleva texto en el contrato del hilo', () => {
    const entry = copilotHistoryEntrySchema.parse({
      type: 'message',
      id: '0d9c6b8e-2a51-4c1e-9f3a-5b2f7d1e8a01',
      at: '2026-12-05T15:00:00.000Z',
      direction: 'in',
      who: null,
      text: null,
      ignored: true,
      hasMedia: false,
      // tipo, autor, multimedia y traza (vacíos en un intento ignorado).
      kind: 'text',
      author: null,
      media: null,
      photo: null,
      property: null,
      trace: null,
    })
    expect(entry).toMatchObject({ ignored: true, text: null })
  })

  it('las rutas son solo de administradores (settings:manage) y de solo lectura', () => {
    const keys = Object.keys(API_ROUTE_POLICIES).filter((k) => k.includes('/copilot/history'))
    expect(keys.sort()).toEqual([
      'GET /v1/tenant/copilot/history',
      'GET /v1/tenant/copilot/history/lead/:id',
      'GET /v1/tenant/copilot/history/thread',
    ])
    for (const k of keys) expect(API_ROUTE_POLICIES[k]).toBe('settings:manage')
  })
})
