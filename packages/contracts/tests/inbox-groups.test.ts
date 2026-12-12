import { describe, expect, it } from 'vitest'
import {
  API_ROUTE_POLICIES,
  GROUP_FEATURES,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  inboxGroupListSchema,
  messageSchema,
  realtimeEventSchema,
  tenantUpdateSchema,
} from '../src'

/*
 * Grupos de WhatsApp en la Bandeja: contrato de la lista, autor de cada mensaje, lo que se
 * puede hacer desde la Bandeja en un grupo, el interruptor y el tiempo real sin lead.
 */

const ID = '00000000-0000-4000-8000-000000000001'
const AT = '2026-12-05T15:00:00.000Z'

describe('grupos en la Bandeja', () => {
  it('las rutas de grupos piden el permiso de la Bandeja (leer)', () => {
    expect(API_ROUTE_POLICIES['GET /v1/inbox/groups']).toBe('conversations:read')
    expect(API_ROUTE_POLICIES['GET /v1/inbox/groups/:id']).toBe('conversations:read')
    expect(API_ROUTE_POLICIES['POST /v1/inbox/groups/:id/read']).toBe('conversations:read')
  })

  it('desde la Bandeja, en un grupo solo texto y citas (lo demás con su explicación)', () => {
    expect(GROUP_FEATURES.reply).toBe(true)
    for (const f of ['image', 'voice', 'react', 'edit', 'deleteForEveryone', 'forward'] as const) {
      expect(GROUP_FEATURES[f]).toMatch(/celular de la línea/)
    }
  })

  it('interruptor «Mostrar grupos»: encendido por defecto y editable por parche', () => {
    expect(INBOX_MEDIA_SETTINGS_DEFAULTS.show_groups).toBe(true)
    const patch = (v: unknown) =>
      tenantUpdateSchema.safeParse({ settings: { inbox: { show_groups: v } } })
    expect(patch(false).success).toBe(true)
    expect(patch('no').success).toBe(false)
  })

  it('mensaje de grupo: autor (sin LID), marca del copiloto opcional', () => {
    const msg = messageSchema.parse({
      id: ID,
      conversationId: ID,
      role: 'user',
      content: 'Hola equipo',
      whatsappMessageId: 'W1',
      tokensUsed: 0,
      createdAt: AT,
      groupAuthor: { key: 'pabc', name: 'Ana', phone: '+573001110002', team: null, line: false },
      copilot: { direction: 'in', status: 'handled', chat: 'g@g.us', proposal: null },
    })
    expect(msg.groupAuthor?.name).toBe('Ana')
    expect(Object.keys(msg.groupAuthor ?? {})).not.toContain('lid')
  })

  it('lista de grupos: vacía y apagada cuando el interruptor está apagado', () => {
    expect(inboxGroupListSchema.parse({ enabled: false, items: [] }).items).toEqual([])
    const item = {
      conversationId: ID,
      group: { id: ID, name: null },
      lastMessage: {
        preview: '🎤 Nota de voz',
        role: 'user',
        kind: 'voice',
        authorName: 'Pedro',
        fromLine: false,
        at: AT,
      },
      unreadCount: 3,
      copilot: false,
      numberId: null,
    }
    expect(inboxGroupListSchema.safeParse({ enabled: true, items: [item] }).success).toBe(true)
    const tooMany = { ...item, unreadCount: 100 }
    expect(inboxGroupListSchema.safeParse({ enabled: true, items: [tooMany] }).success).toBe(false)
  })

  it('tiempo real: un mensaje de grupo llega sin lead y marcado como grupo', () => {
    const ev = realtimeEventSchema.parse({
      id: ID,
      type: 'message.created',
      tenantId: ID,
      at: AT,
      data: { id: ID, conversationId: ID, leadId: null, role: 'user', preview: 'x', group: true },
    })
    expect(ev.type === 'message.created' && ev.data.group).toBe(true)
  })
})
