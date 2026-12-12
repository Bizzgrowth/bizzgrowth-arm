import {
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type Message,
  type MessagingProvider,
} from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { messages } from '@/mocks/handlers/crm-seed'
import { inboxRichHandlers } from '@/mocks/handlers/inbox-rich'
import {
  type ThreadActions,
  ThreadActionsProvider,
} from '../../../../src/features/inbox/messages/context'
import { groupAlbums } from '../../../../src/features/inbox/messages/group'
import { AlbumBubble, RichBubble } from '../../../../src/features/inbox/messages/rich-bubble'
import { createTestQueryClient } from '../../../support/utils'

/*
 * Burbujas por tipo (con el ejemplo de cada una del mock) y menú de acciones con las
 * capacidades POR VÍA: Meta no edita ni elimina para todos (deshabilitado con su explicación),
 * Evolution sí; solo lectura no responde; reaccionar llama a la API; el álbum abre el visor con
 * todas las fotos.
 */

const reacted = vi.fn()
const server = setupServer(
  http.put('*/v1/conversations/:id/messages/:mid/reaction', async ({ request, params }) => {
    reacted(await request.json())
    const m = messages.find((x) => x.id === params.mid)
    return HttpResponse.json({ success: true, data: { ...m, reactions: [] } })
  }),
  ...inboxRichHandlers,
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  reacted.mockReset()
})
afterAll(() => server.close())

const rich = messages.filter((m) =>
  m.kind && m.kind !== 'text' ? true : !!m.linkPreview || !!m.deletedAt || !!m.editedAt,
)
const byKind = (k: Message['kind']) => rich.find((m) => m.kind === k) as Message
const own = (over: Partial<Message> = {}): Message => ({
  id: '11111111-1111-4111-8111-111111111111',
  conversationId: '22222222-2222-4222-8222-222222222222',
  role: 'assistant',
  content: 'Precio: 300 millones',
  whatsappMessageId: 'wamid.X',
  tokensUsed: 0,
  createdAt: new Date().toISOString(),
  senderUserId: 'yo',
  deliveryStatus: 'read',
  kind: 'text',
  reactions: [],
  ...over,
})

function wrap(ui: ReactNode, over: Partial<ThreadActions> = {}) {
  const openViewer = vi.fn()
  const value: ThreadActions = {
    conversationId: '22222222-2222-4222-8222-222222222222',
    provider: 'evolution',
    canWrite: true,
    canModerate: false,
    userId: 'yo',
    isAdmin: false,
    settings: INBOX_MEDIA_SETTINGS_DEFAULTS,
    onReply: vi.fn(),
    onEdit: vi.fn(),
    onForward: vi.fn(),
    openViewer,
    openDialog: vi.fn(),
    selection: { ids: new Set(), items: [], toggle: vi.fn(), clear: vi.fn() },
    ...over,
  }
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <TooltipProvider>
        <ThreadActionsProvider value={value}>{ui}</ThreadActionsProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { openViewer, value }
}

const openMenu = async () => {
  fireEvent.pointerDown(
    screen.getAllByRole('button', { name: /Acciones del mensaje/ })[0] as HTMLElement,
    {
      button: 0,
    },
  )
  return screen.findByRole('menu')
}

describe('burbujas por tipo', () => {
  it('documento, ubicación, contacto, nota de voz, video (sin cargar), eliminado y editado', async () => {
    wrap(
      <>
        {['document', 'location', 'contact', 'voice', 'video'].map((k) => (
          <RichBubble
            key={k}
            msg={byKind(k as Message['kind'])}
            channel="whatsapp"
            animate={false}
          />
        ))}
        <RichBubble
          msg={rich.find((m) => m.deletedAt) as Message}
          channel="whatsapp"
          animate={false}
        />
        <RichBubble
          msg={rich.find((m) => m.editedAt) as Message}
          channel="whatsapp"
          animate={false}
        />
      </>,
    )
    expect(screen.getByText('Certificado de tradición y libertad.pdf')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Descargar Certificado/ })).toBeTruthy()
    expect(screen.getByText('Edificio Mirador del Parque')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Google Maps' }).getAttribute('href')).toContain(
      '4.9183',
    )
    expect(screen.getByText('Carlos Pérez (copropietario)')).toBeTruthy()
    expect(await screen.findByTestId('audio-player')).toBeTruthy()
    // El video NO se carga solo: tarjeta con duración y botón.
    expect(document.querySelector('video')).toBeNull()
    expect(screen.getByRole('button', { name: /Reproducir video de 0:47/ })).toBeTruthy()
    // Lo eliminado por el cliente queda colapsado; «Ver» muestra el original.
    expect(screen.getByText(/El cliente eliminó este mensaje/)).toBeTruthy()
    expect(screen.queryByText(/Mi cédula es 1.020.304.050/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /El cliente eliminó este mensaje/ }))
    expect(screen.getByText(/Mi cédula es 1.020.304.050/)).toBeTruthy()
    expect(screen.getByText('Editado')).toBeTruthy()
    // Nada de HTML del cliente: el nombre del documento va como texto.
    expect(document.querySelector('iframe, object, embed')).toBeNull()
  })

  it('álbum: cuadrícula 2×2 con «+N» y el visor con TODAS las fotos', () => {
    const album = groupAlbums(
      messages.filter((m) => m.conversationId === rich[0]?.conversationId),
    ).find((i) => i.kind === 'album')
    expect(album?.kind).toBe('album')
    if (album?.kind !== 'album') return
    const { openViewer } = wrap(<AlbumBubble items={album.items} animate={false} />)
    const grid = screen.getByTestId('album-grid')
    expect(within(grid).getAllByRole('button')).toHaveLength(4)
    expect(within(grid).getByText('+2')).toBeTruthy()
    expect(screen.getByText('Así quedó la remodelación')).toBeTruthy()
    fireEvent.click(within(grid).getAllByRole('button')[1] as HTMLElement)
    expect(openViewer).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ kind: 'image' })]),
      1,
    )
    expect(openViewer.mock.calls[0]?.[0]).toHaveLength(album.items.length)
  })
})

describe('acciones según la vía', () => {
  const check = async (provider: MessagingProvider) => {
    wrap(<RichBubble msg={own()} channel="whatsapp" animate={false} />, { provider })
    return openMenu()
  }

  it('Meta (Cloud API): «Editar» y «Eliminar para todos» deshabilitados con la explicación', async () => {
    const menu = await check('meta')
    const edit = within(menu).getByRole('menuitem', { name: /Editar/ })
    expect(edit.getAttribute('aria-disabled')).toBe('true')
    expect(edit.textContent).toContain('Meta) no permite editar')
    const del = within(menu).getByRole('menuitem', { name: /Eliminar para todos/ })
    expect(del.getAttribute('aria-disabled')).toBe('true')
    // Reaccionar sí lo permite la Cloud API.
    fireEvent.click(within(menu).getByRole('button', { name: 'Reaccionar 👍' }))
    await waitFor(() => expect(reacted).toHaveBeenCalledWith({ emoji: '👍' }))
  })

  it('Evolution (QR): editar y eliminar para todos habilitados en lo propio', async () => {
    const menu = await check('evolution')
    expect(
      within(menu)
        .getByRole('menuitem', { name: /Editar/ })
        .getAttribute('aria-disabled'),
    ).toBeNull()
    expect(
      within(menu)
        .getByRole('menuitem', { name: /Eliminar para todos/ })
        .getAttribute('aria-disabled'),
    ).toBeNull()
  })

  it('Twilio no reacciona; pasados 15 min no se edita; solo lectura no responde', async () => {
    wrap(
      <RichBubble
        msg={own({ createdAt: new Date(Date.now() - 20 * 60_000).toISOString() })}
        channel="whatsapp"
        animate={false}
      />,
      {
        provider: 'evolution',
      },
    )
    let menu = await openMenu()
    expect(within(menu).getByRole('menuitem', { name: /Editar/ }).textContent).toContain(
      '15 minutos',
    )
    cleanup()
    wrap(<RichBubble msg={own()} channel="whatsapp" animate={false} />, {
      provider: 'twilio',
      canWrite: false,
    })
    menu = await openMenu()
    expect(
      (within(menu).getByRole('button', { name: 'Reaccionar 👍' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(
      within(menu)
        .getByRole('menuitem', { name: /Responder/ })
        .getAttribute('aria-disabled'),
    ).toBe('true')
    // Destacar siempre (personal).
    expect(
      within(menu)
        .getByRole('menuitem', { name: /Destacar/ })
        .getAttribute('aria-disabled'),
    ).toBeNull()
  })
})
