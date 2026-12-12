import type { Message, MessagePage } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { type MessagesCache, mergeNewestPage } from '@/features/leads/messages-cache'

const at = (min: number) => new Date(Date.UTC(2026, 10, 10, 12, min)).toISOString()
const msg = (id: string, min: number): Message => ({
  id,
  conversationId: 'c1',
  role: 'user',
  content: id,
  whatsappMessageId: null,
  tokensUsed: 0,
  createdAt: at(min),
})
const page = (items: Message[], nextBefore: string | null): MessagePage => ({ items, nextBefore })
const cache = (...pages: MessagePage[]): MessagesCache => ({
  pages,
  pageParams: pages.map((_, i) => (i === 0 ? null : `p${i}`)),
})
const ids = (c: MessagesCache | null) => c?.pages.map((p) => p.items.map((m) => m.id))

describe('mergeNewestPage (mensajes nuevos sin recargar el historial)', () => {
  it('añade lo nuevo a la primera página y conserva las anteriores', () => {
    const current = cache(
      page([msg('c', 3), msg('d', 4)], at(3)),
      page([msg('a', 1), msg('b', 2)], null),
    )
    const fresh = page([msg('d', 4), msg('e', 5)], at(4))
    expect(ids(mergeNewestPage(current, fresh))).toEqual([
      ['c', 'd', 'e'],
      ['a', 'b'],
    ])
  })

  it('reemplaza la burbuja "Enviando…" por el mensaje real', () => {
    const current = cache(
      page([msg('c', 3), msg('pending-1', 4)], at(3)),
      page([msg('a', 1)], null),
    )
    const fresh = page([msg('c', 3), msg('real', 4)], at(3))
    expect(ids(mergeNewestPage(current, fresh))).toEqual([['c', 'real'], ['a']])
  })

  it('no duplica mensajes que ya están en páginas anteriores', () => {
    const current = cache(page([msg('c', 3)], at(3)), page([msg('a', 1), msg('b', 2)], null))
    const fresh = page([msg('b', 2), msg('c', 3), msg('d', 4)], at(2))
    expect(ids(mergeNewestPage(current, fresh))).toEqual([
      ['c', 'd'],
      ['a', 'b'],
    ])
  })

  it('pide recargar todo si hay un hueco (más mensajes nuevos de los que caben)', () => {
    const current = cache(page([msg('c', 3)], at(3)), page([msg('a', 1)], null))
    const fresh = page([msg('x', 10), msg('y', 11)], at(10))
    expect(mergeNewestPage(current, fresh)).toBeNull()
  })

  it('sin mensajes nuevos deja la caché igual', () => {
    const current = cache(page([msg('c', 3)], at(3)), page([msg('a', 1)], null))
    expect(mergeNewestPage(current, page([], null))).toBe(current)
  })
})
