import type { InboxItem } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { forwardDelivery, keepDeliveryForward } from '../../../src/features/inbox/delivery'

/* El estado de entrega de la fila nunca retrocede (misma regla que la API). */

describe('forwardDelivery', () => {
  it('avanza enviado → entregado → leído y nunca retrocede', () => {
    expect(forwardDelivery('sent', 'delivered')).toBe('delivered')
    expect(forwardDelivery('delivered', 'read')).toBe('read')
    expect(forwardDelivery('read', 'delivered')).toBe('read')
    expect(forwardDelivery('read', 'sent')).toBe('read')
    expect(forwardDelivery('delivered', 'pending')).toBe('delivered')
    expect(forwardDelivery('read', null)).toBe('read')
    expect(forwardDelivery(null, 'sent')).toBe('sent')
  })

  it('fallido solo antes de entregarse; un reintento desde fallido sí avanza', () => {
    expect(forwardDelivery('sent', 'failed')).toBe('failed')
    expect(forwardDelivery('pending', 'failed')).toBe('failed')
    expect(forwardDelivery('delivered', 'failed')).toBe('delivered')
    expect(forwardDelivery('failed', 'pending')).toBe('pending')
    expect(forwardDelivery('failed', 'sent')).toBe('sent')
  })
})

const row = (at: string, status: string | null, role: 'assistant' | 'user' = 'assistant') =>
  ({
    conversationId: 'c1',
    lastMessage: { preview: 'Hola', role, at, deliveryStatus: status },
  }) as InboxItem

describe('keepDeliveryForward', () => {
  it('mismo mensaje: conserva el estado más avanzado', () => {
    const at = '2026-11-29T10:00:00Z'
    const kept = keepDeliveryForward(row(at, 'read'), row(at, 'delivered'))
    expect(kept.lastMessage?.deliveryStatus).toBe('read')
  })

  it('mensaje nuevo (otra hora u otro autor): se toma tal cual', () => {
    const newer = row('2026-11-29T10:05:00Z', 'sent')
    expect(keepDeliveryForward(row('2026-11-29T10:00:00Z', 'read'), newer)).toBe(newer)
    const reply = row('2026-11-29T10:00:00Z', null, 'user')
    expect(keepDeliveryForward(row('2026-11-29T10:00:00Z', 'read'), reply)).toBe(reply)
    expect(keepDeliveryForward(undefined, newer)).toBe(newer)
  })
})
