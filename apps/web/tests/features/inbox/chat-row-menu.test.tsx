import type { InboxItem } from '@inmobiliaria/contracts'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { okJson } from '@/mocks/handlers/crm-seed'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import * as st from '@/mocks/handlers/inbox-state'
import { inboxItemsNow, inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadHandlers } from '@/mocks/handlers/leads'
import { v1 } from '@/mocks/handlers/shared-b'
import { renderInboxPage } from '../../support/inbox-page-render'

/*
 * Lista de chats de la Bandeja: las palomitas de la fila siguen al hilo en vivo (gris →
 * azul con `message.updated`, sin retroceder), el menú de la fila se abre por las tres vías con
 * las mismas acciones según el rol, «Eliminar chat» desde el menú y un chat que ya no existe
 * (404) se quita de la lista y se cierra con aviso suave.
 */

const toasts = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), toasts) }))

/** EventSource falso: emite eventos SSE desde la prueba. */
class FakeEventSource {
  static instances: FakeEventSource[] = []
  static readonly CLOSED = 2
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  private listeners = new Map<string, ((e: MessageEvent<string>) => void)[]>()
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this)
    queueMicrotask(() => this.onopen?.())
  }
  addEventListener(name: string, fn: (e: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), fn])
  }
  removeEventListener(name: string, fn: (e: MessageEvent<string>) => void) {
    this.listeners.set(
      name,
      (this.listeners.get(name) ?? []).filter((f) => f !== fn),
    )
  }
  close() {
    this.readyState = 2
  }
  emit(type: string, data: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify({ type, data }) })
    for (const fn of this.listeners.get(type) ?? []) fn(event)
  }
}

const server = setupServer(...inboxToolHandlers, ...inboxHandlers, ...leadHandlers)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  st.deleted.clear()
  vi.clearAllMocks()
})
afterAll(() => server.close())

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(80)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(2000)
})

const list = () => screen.findByRole('list', { name: 'Conversaciones' })
const rowOf = async (id: string) => {
  const el = (await list()).querySelector<HTMLElement>(`[data-inbox-row="${id}"]`)
  if (!el) throw new Error(`sin fila ${id}`)
  return el
}
const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((el) => el.textContent)

const outgoing = (): InboxItem => {
  const item = inboxItemsNow().find((i) => i.lastMessage?.role === 'assistant' && !i.pinned)
  if (!item) throw new Error('sin chat con un saliente al final')
  return item
}
const byName = (name: string) => {
  const item = inboxItemsNow().find((i) => i.lead.name === name)
  if (!item) throw new Error(`sin chat de ${name}`)
  return item
}

describe('Palomitas de la fila', () => {
  it('pasan de ✓✓ gris a ✓✓ azul con el evento de estado y no retroceden', async () => {
    const base = outgoing()
    let status = 'delivered'
    const current = () => ({
      ...base,
      lastMessage: base.lastMessage ? { ...base.lastMessage, deliveryStatus: status } : null,
    })
    server.use(
      http.get(v1('/inbox'), () => okJson({ items: [current()], nextCursor: null, pinned: [] })),
      http.get(v1('/inbox/:id'), () => okJson(current())),
    )
    await renderInboxPage()
    const delivered = within(await rowOf(base.conversationId)).getByLabelText('Entregado')
    expect(delivered.getAttribute('class')).toContain('text-muted-foreground')

    status = 'read'
    const sse = FakeEventSource.instances.at(-1)
    act(() => {
      sse?.emit('message.updated', {
        id: crypto.randomUUID(),
        conversationId: base.conversationId,
        change: 'status',
      })
    })
    const read = await waitFor(() =>
      within(
        document.querySelector(`[data-inbox-row="${base.conversationId}"]`) as HTMLElement,
      ).getByLabelText('Leído'),
    )
    expect(read.getAttribute('class')).toContain('text-info')

    // Una respuesta vieja (cruzada) no devuelve «leído» a «entregado».
    status = 'delivered'
    act(() => {
      sse?.emit('message.updated', {
        id: crypto.randomUUID(),
        conversationId: base.conversationId,
        change: 'status',
      })
    })
    await new Promise((r) => setTimeout(r, 700))
    const row = await rowOf(base.conversationId)
    expect(within(row).getByLabelText('Leído')).toBeTruthy()
    expect(within(row).queryByLabelText('Entregado')).toBeNull()
  })
})

const ADMIN_MENU = [
  'Abrir chat',
  'Ver perfil del contacto',
  'Archivar chat',
  /Fijar chat|Desfijar chat/,
  /Marcar como (no )?leído/,
  'Etiquetas…',
  /Bloquear contacto|Desbloquear contacto/,
  'Eliminar chat',
]

describe('Menú de la fila: tres vías, mismas acciones', () => {
  it('clic derecho, flechita y Mayús+F10 abren el mismo menú con las acciones del admin', async () => {
    const target = byName('Daniela Cárdenas')
    await renderInboxPage()
    const row = await rowOf(target.conversationId)

    fireEvent.contextMenu(row, { clientX: 40, clientY: 40 })
    const viaRight = names(await screen.findByRole('menu'))
    expect(viaRight).toHaveLength(ADMIN_MENU.length)
    ADMIN_MENU.forEach((label, i) => {
      expect(viaRight[i]).toMatch(label)
    })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    const chevron = within(row.closest('li') as HTMLElement).getByRole('button', {
      name: 'Opciones del chat',
    })
    await userEvent.click(chevron)
    expect(names(await screen.findByRole('menu'))).toEqual(viaRight)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    row.focus()
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true })
    expect(names(await screen.findByRole('menu'))).toEqual(viaRight)
  })

  it('pulsación larga en táctil abre el mismo menú', async () => {
    const target = byName('Daniela Cárdenas')
    await renderInboxPage()
    const row = await rowOf(target.conversationId)
    vi.useFakeTimers()
    try {
      fireEvent.pointerDown(row, { pointerType: 'touch', clientX: 20, clientY: 30 })
      act(() => {
        vi.advanceTimersByTime(750)
      })
    } finally {
      vi.useRealTimers()
    }
    const menu = await screen.findByRole('menu')
    expect(names(menu)).toEqual(['Abrir chat', 'Ver perfil del contacto', ...names(menu).slice(2)])
    expect(names(menu)).toContain('Eliminar chat')
    // Levantar el dedo (el primitivo ignora ese «soltar» unos ms: que no pase a la otra prueba).
    fireEvent.pointerUp(document.body, { pointerType: 'touch' })
    await new Promise((r) => setTimeout(r, 450))
  })

  it('solo lectura: abrir, perfil y estados personales; sin etiquetas, bloquear ni eliminar', async () => {
    const target = byName('Daniela Cárdenas')
    await renderInboxPage('/bandeja', 'read_only')
    fireEvent.contextMenu(await rowOf(target.conversationId))
    const items = names(await screen.findByRole('menu'))
    expect(items).toContain('Abrir chat')
    expect(items).toContain('Archivar chat')
    expect(items.some((n) => /Etiquetas|Bloquear|Eliminar/.test(n ?? ''))).toBe(false)
  })

  it('«Ver perfil del contacto» abre el chat con su perfil', async () => {
    const target = byName('Daniela Cárdenas')
    const { router } = await renderInboxPage()
    fireEvent.contextMenu(await rowOf(target.conversationId))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Ver perfil del contacto' }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ c: target.conversationId }),
    )
    expect(await screen.findByRole('dialog', { name: /Perfil de Daniela/ })).toBeTruthy()
  })
})

describe('Eliminar chat desde el menú y chats que ya no existen', () => {
  it('eliminar pide la misma confirmación que el perfil y quita la fila', async () => {
    const target = byName('Daniela Cárdenas')
    await renderInboxPage()
    fireEvent.contextMenu(await rowOf(target.conversationId))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Eliminar chat' }))
    const dialog = await screen.findByRole('dialog', { name: '¿Eliminar este chat?' })
    expect(within(dialog).getByText(/Un administrador puede recuperarlo/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Eliminar chat' }))
    await waitFor(async () =>
      expect(
        (await list()).querySelector(`[data-inbox-row="${target.conversationId}"]`),
      ).toBeNull(),
    )
    expect(st.deleted.has(target.conversationId)).toBe(true)
  })

  it('404 (ya lo eliminó otra persona): se quita, se cierra el chat abierto y avisa sin el error crudo', async () => {
    const target = byName('Daniela Cárdenas')
    const { router } = await renderInboxPage(`/bandeja?c=${target.conversationId}`)
    const row = await rowOf(target.conversationId)
    // Otro asesor lo elimina por su lado.
    st.deleted.set(target.conversationId, { at: new Date().toISOString(), by: 'Otra persona' })
    fireEvent.contextMenu(row)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Eliminar chat' }))
    const dialog = await screen.findByRole('dialog', { name: '¿Eliminar este chat?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Eliminar chat' }))

    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('c'))
    expect((await list()).querySelector(`[data-inbox-row="${target.conversationId}"]`)).toBeNull()
    await waitFor(() =>
      expect(toasts.info).toHaveBeenCalledWith('Este chat ya no existe', expect.anything()),
    )
    expect(toasts.error).not.toHaveBeenCalled()
  })

  it('eliminado por otro lado (tiempo real): la fila se va sola y el chat abierto se cierra', async () => {
    const target = byName('Daniela Cárdenas')
    const { router } = await renderInboxPage(`/bandeja?c=${target.conversationId}`)
    await rowOf(target.conversationId)
    st.deleted.set(target.conversationId, { at: new Date().toISOString(), by: 'Otra persona' })
    act(() => {
      FakeEventSource.instances.at(-1)?.emit('conversation.updated', {
        id: target.conversationId,
        leadId: target.lead.id,
        status: 'closed',
        botPaused: false,
        takenBy: null,
        lastMessageAt: null,
      })
    })
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('c'))
    expect((await list()).querySelector(`[data-inbox-row="${target.conversationId}"]`)).toBeNull()
    expect(toasts.info).toHaveBeenCalledWith('Este chat ya no existe', expect.anything())
  })
})

describe('Cerrar el chat abierto: botón ✕ y Esc', () => {
  it('el botón «Cerrar chat» cierra el chat', async () => {
    const target = byName('Daniela Cárdenas')
    const { router } = await renderInboxPage(`/bandeja?c=${target.conversationId}`)
    await userEvent.click(await screen.findByRole('button', { name: 'Cerrar chat' }))
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('c'))
  })

  it('Esc cierra el chat, pero con un menú abierto solo cierra el menú', async () => {
    const target = byName('Daniela Cárdenas')
    const { router } = await renderInboxPage(`/bandeja?c=${target.conversationId}`)
    await screen.findByRole('button', { name: 'Cerrar chat' })
    fireEvent.contextMenu(await rowOf(target.conversationId))
    await screen.findByRole('menu')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(router.state.location.search).toMatchObject({ c: target.conversationId })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty('c'))
  })
})

describe('Leído solo con la pestaña a la vista', () => {
  it('con la pestaña oculta el chat abierto NO se marca leído; al volver, sí', async () => {
    const target = byName('Daniela Cárdenas')
    st.markedUnread.add(target.conversationId)
    const reads: string[] = []
    const spy = ({ request }: { request: Request }) => {
      if (request.method === 'POST' && request.url.endsWith('/read')) reads.push(request.url)
    }
    server.events.on('request:start', spy)
    let visibility: DocumentVisibilityState = 'hidden'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    try {
      await renderInboxPage(`/bandeja?c=${target.conversationId}`)
      await screen.findByRole('button', { name: 'Cerrar chat' })
      await new Promise((r) => setTimeout(r, 200))
      expect(reads).toEqual([])
      act(() => {
        visibility = 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await waitFor(() => expect(reads).toHaveLength(1))
      expect(reads[0]).toContain(target.conversationId)
    } finally {
      server.events.removeListener('request:start', spy)
      st.markedUnread.delete(target.conversationId)
    }
  })
})

describe('Pestaña en segundo plano: conteos al instante', () => {
  it('un mensaje con la pestaña oculta pide los conteos YA (sin esperar temporizadores)', async () => {
    const target = byName('Daniela Cárdenas')
    await renderInboxPage()
    await list()
    const counts: number[] = []
    const spy = ({ request }: { request: Request }) => {
      if (request.url.includes('/inbox/counts')) counts.push(Date.now())
    }
    server.events.on('request:start', spy)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    try {
      const sse = FakeEventSource.instances.at(-1)
      act(() => {
        sse?.emit('message.created', {
          id: crypto.randomUUID(),
          conversationId: target.conversationId,
          leadId: target.lead.id,
          role: 'user',
          preview: 'hola',
        })
      })
      await waitFor(() => expect(counts.length).toBeGreaterThan(0), { timeout: 400 })
    } finally {
      server.events.removeListener('request:start', spy)
    }
  })
})

describe('Celular con un chat abierto: la burbuja del Asistente no tapa los mensajes', () => {
  it('marca <html data-inbox-chat-open> con el chat abierto en pantalla angosta y la quita al cerrarlo', async () => {
    const target = byName('Daniela Cárdenas')
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q: string) =>
        ({
          matches: false,
          media: q,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
    const { router } = await renderInboxPage(`/bandeja?c=${target.conversationId}`)
    await waitFor(() => expect(document.documentElement.dataset.inboxChatOpen).toBe(''))
    await act(async () => {
      await router.navigate({ to: '/bandeja', search: {} })
    })
    await waitFor(() => expect(document.documentElement.dataset.inboxChatOpen).toBeUndefined())
  })
})

describe('Foto de perfil lista (conversation.avatar) con el chat abierto', () => {
  it('refresca el chat abierto aunque no esté en la lista cargada', async () => {
    const target = byName('Daniela Cárdenas')
    const itemReqs: string[] = []
    const spy = ({ request }: { request: Request }) => {
      if (request.method === 'GET' && request.url.endsWith(`/inbox/${target.conversationId}`))
        itemReqs.push(request.url)
    }
    await renderInboxPage(`/bandeja?c=${target.conversationId}`)
    await screen.findByRole('button', { name: 'Cerrar chat' })
    server.events.on('request:start', spy)
    try {
      const sse = FakeEventSource.instances.at(-1)
      act(() => {
        sse?.emit('conversation.avatar', { leadId: target.lead.id })
      })
      await waitFor(() => expect(itemReqs.length).toBeGreaterThan(0))
    } finally {
      server.events.removeListener('request:start', spy)
    }
  })
})
