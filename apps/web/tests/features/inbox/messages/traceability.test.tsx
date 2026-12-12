import { INBOX_MEDIA_SETTINGS_DEFAULTS, type Message } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { type ReactNode, useState } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  type MessageDialog,
  type ThreadActions,
  ThreadActionsProvider,
} from '../../../../src/features/inbox/messages/context'
import { MessageDialogs } from '../../../../src/features/inbox/messages/message-dialogs'
import { RichBubble } from '../../../../src/features/inbox/messages/rich-bubble'
import { selectionAsText } from '../../../../src/features/inbox/messages/selection-bar'
import { setTyping, TypingLabel, useTyping } from '../../../../src/features/inbox/typing'
import { createTestQueryClient } from '../../../support/utils'

/*
 * Trazabilidad en la Bandeja: etiquetas de eliminado (cliente, celular, CRM con nombre),
 * marca de oculto expandible, «Editado» con el historial al pasar el mouse o tocar, estados
 * (⏱ ✓ ✓✓ gris ✓✓ azul ⚠ con «Reintentar»), «Info del mensaje», menú contextual propio (clic
 * derecho, pulsación larga y teclado: tecla de menú / Mayús+F10), selección múltiple y
 * «escribiendo…».
 */

const retried = vi.fn()
const server = setupServer(
  http.post('*/v1/conversations/:id/messages/:mid/retry', ({ params }) => {
    retried(params.mid)
    return HttpResponse.json({ success: true, data: base({ deliveryStatus: 'pending' }) })
  }),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  retried.mockReset()
  vi.useRealTimers()
})
afterAll(() => server.close())

const CONV = '22222222-2222-4222-8222-222222222222'
const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
function base(over: Partial<Message> = {}): Message {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    conversationId: CONV,
    role: 'assistant',
    content: 'Precio: 300 millones',
    whatsappMessageId: 'wamid.X',
    tokensUsed: 0,
    createdAt: at(5),
    senderUserId: 'yo',
    deliveryStatus: 'read',
    kind: 'text',
    reactions: [],
    ...over,
  }
}
const rev = (
  action: 'edit' | 'delete' | 'hide',
  by: 'customer' | 'team',
  content: string,
  min: number,
  via: 'customer' | 'phone' | 'crm',
  userName: string | null = null,
) => ({
  id: crypto.randomUUID(),
  content,
  action,
  by,
  via,
  userId: null,
  userName,
  at: at(min),
})

function Harness({ children, over }: { children: ReactNode; over: Partial<ThreadActions> }) {
  const [dialog, setDialog] = useState<MessageDialog | null>(null)
  const value: ThreadActions = {
    conversationId: CONV,
    provider: 'evolution',
    canWrite: true,
    canModerate: false,
    userId: 'yo',
    isAdmin: false,
    settings: INBOX_MEDIA_SETTINGS_DEFAULTS,
    onReply: vi.fn(),
    onEdit: vi.fn(),
    onForward: vi.fn(),
    openViewer: vi.fn(),
    openDialog: setDialog,
    selection: { ids: new Set(), items: [], toggle: vi.fn(), clear: vi.fn() },
    ...over,
  }
  return (
    <ThreadActionsProvider value={value}>
      {children}
      <MessageDialogs dialog={dialog} onClose={() => setDialog(null)} />
    </ThreadActionsProvider>
  )
}

function wrap(ui: ReactNode, over: Partial<ThreadActions> = {}) {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <TooltipProvider>
        <Harness over={over}>{ui}</Harness>
      </TooltipProvider>
    </QueryClientProvider>,
  )
}
const bubble = (msg: Message) => <RichBubble msg={msg} channel="whatsapp" animate={false} />
const bubbleEl = (id: string) =>
  document.querySelector(`[data-message-id="${id}"] .msg-press`) as HTMLElement

describe('etiquetas de trazabilidad', () => {
  it('eliminado por el cliente, desde el celular y desde el CRM: el contenido sigue visible', () => {
    wrap(
      <>
        {bubble(
          base({
            id: 'a0000000-0000-4000-8000-000000000001',
            role: 'user',
            content: 'Mi cédula es 123',
            deletedAt: at(2),
            deletedVia: 'customer',
            deletedBy: 'customer',
          }),
        )}
        {bubble(
          base({
            id: 'a0000000-0000-4000-8000-000000000002',
            content: 'Precio especial',
            deletedAt: at(2),
            deletedVia: 'phone',
            deletedBy: 'team',
          }),
        )}
        {bubble(
          base({
            id: 'a0000000-0000-4000-8000-000000000003',
            content: 'Dirección exacta',
            deletedAt: at(2),
            deletedVia: 'crm',
            deletedBy: 'team',
            deletedByName: 'Ana Asesora',
          }),
        )}
        {bubble(
          base({
            id: 'a0000000-0000-4000-8000-000000000004',
            content: '',
            deletedAt: at(2),
            deletedVia: 'customer',
            contentWithheld: true,
          }),
        )}
      </>,
    )
    // Colapsados por defecto, sin el contenido ni reacciones; «Ver»/«Ocultar» lo alterna.
    expect(screen.getAllByText(/El cliente eliminó este mensaje/)).toHaveLength(2)
    expect(screen.getByText(/Eliminado desde el celular/)).toBeTruthy()
    expect(screen.getByText(/Eliminado para todos por Ana Asesora/)).toBeTruthy()
    expect(screen.queryByText('Mi cédula es 123')).toBeNull()
    expect(screen.queryByText('Precio especial')).toBeNull()
    expect(screen.queryByText('Dirección exacta')).toBeNull()
    // El contenido retenido por la política tampoco se muestra hasta pulsar «Ver».
    const crm = screen.getByRole('button', { name: /Eliminado para todos por Ana Asesora/ })
    expect(crm.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(crm)
    expect(screen.getByText('Dirección exacta')).toBeTruthy()
    expect(crm.getAttribute('aria-expanded')).toBe('true')
    expect(crm.textContent).toContain('Ocultar')
    // Atenuado para consulta: sin el color de la burbuja y sin menú de responder/reaccionar.
    const shown = screen.getByText('Dirección exacta').closest('.msg-press') as HTMLElement
    expect(shown.className).not.toContain('bg-primary')
    expect(shown.className).toContain('border-dashed')
    fireEvent.click(crm)
    expect(screen.queryByText('Dirección exacta')).toBeNull()
    fireEvent.click(
      screen.getAllByRole('button', { name: /El cliente eliminó este mensaje/ })[1] as HTMLElement,
    )
    expect(screen.getByText(/visible solo para quien la inmobiliaria autorizó/)).toBeTruthy()
  })

  it('un eliminado con reacciones no las muestra y no ofrece reaccionar ni responder', () => {
    const msg = base({
      id: 'a0000000-0000-4000-8000-000000000009',
      content: 'Se borró',
      deletedAt: at(2),
      deletedVia: 'crm',
      deletedBy: 'team',
      reactions: [{ emoji: '👍', by: 'customer', userId: null, at: at(3) }],
    })
    wrap(bubble(msg))
    fireEvent.click(screen.getByRole('button', { name: /Eliminado para todos/ }))
    expect(screen.queryByText('👍')).toBeNull()
    expect(screen.queryByRole('button', { name: /Responder|Reaccionar|Reenviar/ })).toBeNull()
  })

  it('oculto «para mí»: marca con quién y hora que se expande; el admin ve «Restaurar»', () => {
    const msg = base({
      role: 'user',
      content: 'era para otro chat',
      hiddenAt: at(1),
      hiddenByName: 'Ana Asesora',
    })
    wrap(bubble(msg), { canModerate: true })
    expect(screen.queryByText('era para otro chat')).toBeNull()
    const marker = screen.getByRole('button', { name: /Mensaje oculto por Ana Asesora/ })
    expect(marker.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: /Restaurar/ })).toBeTruthy()
    fireEvent.click(marker)
    expect(screen.getByText('era para otro chat')).toBeTruthy()
  })

  it('«Editado»: al pasar el mouse o tocar, el historial (original, ediciones con autor, actual)', async () => {
    const msg = base({
      role: 'user',
      content: 'Busco de 1 habitación',
      editedAt: at(1),
      revisions: [
        rev('edit', 'customer', 'Busco de 3 habitaciones', 3, 'customer'),
        rev('edit', 'customer', 'Busco de 2 habitaciones', 1, 'customer'),
      ],
    })
    wrap(bubble(msg))
    const badge = screen.getByRole('button', { name: /Editado: ver la versión anterior/ })
    fireEvent.pointerEnter(badge, { pointerType: 'mouse' })
    const pop = await screen.findByRole('dialog')
    const items = within(pop)
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '')
    expect(items[0]).toMatch(/Original.*Busco de 3 habitaciones/)
    expect(items[1]).toMatch(/Edición 1.*Cliente.*Busco de 2 habitaciones/)
    expect(items[2]).toMatch(/Actual.*Busco de 1 habitación/)
  })
})

describe('estados e Info del mensaje', () => {
  it('⏱ ✓ ✓✓ y ✓✓ azul con su etiqueta; ⚠ no entregado con «Reintentar» que llama a la API', async () => {
    wrap(
      <>
        {(['pending', 'sent', 'delivered', 'read'] as const).map((s, i) =>
          bubble(base({ id: `b000000${i}-0000-4000-8000-000000000000`, deliveryStatus: s })),
        )}
        {bubble(base({ id: 'c0000000-0000-4000-8000-000000000000', deliveryStatus: 'failed' }))}
      </>,
    )
    for (const label of ['Enviando', 'Enviado', 'Entregado', 'Leído']) {
      expect(screen.getByLabelText(label)).toBeTruthy()
    }
    expect(screen.getByText('No se entregó')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Reintentar/ }))
    await waitFor(() =>
      expect(retried).toHaveBeenCalledWith('c0000000-0000-4000-8000-000000000000'),
    )
  })

  it('«Info del mensaje» muestra enviado, entregado y leído con hora', async () => {
    const msg = base({ sentAt: at(5), deliveredAt: at(4), readAt: at(3) })
    wrap(bubble(msg))
    fireEvent.contextMenu(bubbleEl(msg.id), { clientX: 10, clientY: 10 })
    const menu = await screen.findByRole('menu')
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Info del mensaje/ }))
    const dlg = await screen.findByRole('dialog', { name: 'Info del mensaje' })
    for (const row of ['Enviado', 'Entregado', 'Leído']) {
      const li = within(dlg).getByText(row).closest('li')
      expect(li?.textContent).not.toContain('—')
    }
  })
})

describe('menú como WhatsApp: clic derecho, pulsación larga y teclado', () => {
  it('clic derecho abre el menú propio (no el del navegador) con todas las opciones', async () => {
    const msg = base()
    wrap(bubble(msg))
    const ev = fireEvent.contextMenu(bubbleEl(msg.id), { clientX: 20, clientY: 20 })
    expect(ev).toBe(false) // preventDefault: el menú del navegador no sale
    const menu = await screen.findByRole('menu')
    for (const name of [
      'Responder',
      'Copiar',
      'Reenviar',
      'Destacar',
      'Info del mensaje',
      'Editar',
      'Seleccionar',
      'Eliminar para mí',
      'Eliminar para todos',
    ]) {
      expect(within(menu).getByRole('menuitem', { name: new RegExp(name) })).toBeTruthy()
    }
    expect(within(menu).getByRole('button', { name: 'Reaccionar 👍' })).toBeTruthy()
  })

  it('pulsación larga en táctil abre el mismo menú', async () => {
    vi.useFakeTimers()
    const msg = base({ role: 'user', senderUserId: null, deliveryStatus: null })
    wrap(bubble(msg))
    fireEvent.pointerDown(bubbleEl(msg.id), { pointerType: 'touch', clientX: 5, clientY: 5 })
    act(() => {
      vi.advanceTimersByTime(800)
    })
    vi.useRealTimers()
    const menu = await screen.findByRole('menu')
    // Del cliente: sin «Eliminar para todos» ni «Editar» habilitado.
    expect(within(menu).queryByRole('menuitem', { name: /Eliminar para todos/ })).toBeNull()
    expect(
      within(menu)
        .getByRole('menuitem', { name: /Editar/ })
        .getAttribute('aria-disabled'),
    ).toBe('true')
  })

  it('teclado: Mayús+F10 y la tecla de menú abren el menú con el foco dentro', async () => {
    const msg = base()
    wrap(bubble(msg))
    const chevron = screen.getByRole('button', { name: /Acciones del mensaje/ })
    chevron.focus()
    fireEvent.keyDown(chevron, { key: 'F10', shiftKey: true })
    const menu = await screen.findByRole('menu')
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    fireEvent.keyDown(chevron, { key: 'ContextMenu' })
    expect(await screen.findByRole('menu')).toBeTruthy()
  })

  it('«Seleccionar» entra en la selección múltiple; copiar varios lleva hora y autor', async () => {
    const toggle = vi.fn()
    const msg = base()
    wrap(bubble(msg), { selection: { ids: new Set(), items: [], toggle, clear: vi.fn() } })
    fireEvent.contextMenu(bubbleEl(msg.id), { clientX: 10, clientY: 10 })
    fireEvent.click(await screen.findByRole('menuitem', { name: /Seleccionar/ }))
    expect(toggle).toHaveBeenCalledWith(msg)
    const text = selectionAsText([
      base({ id: 'x2', content: '*Hola* cliente', createdAt: at(1) }),
      base({ id: 'x1', role: 'user', content: 'Buenas', createdAt: at(2) }),
    ])
    expect(text.split('\n')).toHaveLength(2)
    expect(text).toMatch(/^\[.+\] Cliente: Buenas\n\[.+\] Equipo: \*Hola\* cliente$/)
  })
})

function Probe() {
  const s = useTyping('conv-1')
  return s ? <TypingLabel state={s} /> : <span>quieto</span>
}

describe('«escribiendo…»', () => {
  it('aparece con el evento y caduca solo; «paused» lo quita', () => {
    vi.useFakeTimers()
    render(<Probe />)
    act(() => setTyping('conv-1', 'composing'))
    expect(screen.getByText('escribiendo')).toBeTruthy()
    act(() => setTyping('conv-1', 'recording'))
    expect(screen.getByText('grabando audio')).toBeTruthy()
    act(() => setTyping('conv-1', 'paused'))
    expect(screen.getByText('quieto')).toBeTruthy()
    act(() => setTyping('conv-1', 'composing'))
    act(() => {
      vi.advanceTimersByTime(9_000)
    })
    expect(screen.getByText('quieto')).toBeTruthy()
  })
})
