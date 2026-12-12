import type { Message } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { copilotHistoryHandlers } from '@/mocks/handlers/copilot-history'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxGroupHandlers } from '@/mocks/handlers/inbox-groups'
import { inboxRichHandlers } from '@/mocks/handlers/inbox-rich'
import { inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadConversationHandlers } from '@/mocks/handlers/lead-conversations'
import { leadHandlers } from '@/mocks/handlers/leads'
import { groupAlbums } from '../../../src/features/inbox/messages/group'
import { validateInboxSearch } from '../../../src/features/inbox/search'
import { FakeEventSource } from '../../support/fake-event-source'
import { renderInboxPage } from '../../support/inbox-page-render'

/*
 * Bandeja › «Grupos»: el chip (con cuántos grupos tienen mensajes sin leer), la lista como
 * WhatsApp (avatar, nombre, «Autor: último mensaje», no leídos), el hilo del grupo con el nombre de
 * cada autor, la nota de voz con su transcripción, la marca del copiloto con su enlace (solo
 * administradores), el compositor (texto y citas; fotos y notas de voz deshabilitadas con su
 * explicación) y el panel del grupo con los participantes conocidos.
 */

// Mismo orden que el panel (`mocks/handlers.ts`): grupos y Bandeja rica antes de `/inbox/:id`.
const server = setupServer(
  ...inboxGroupHandlers,
  ...inboxRichHandlers,
  ...inboxToolHandlers,
  ...inboxHandlers,
  ...leadConversationHandlers,
  ...leadHandlers,
  ...copilotHistoryHandlers,
)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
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
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(4000)
})

describe('Bandeja › Grupos', () => {
  it('la URL acepta la vista y el grupo abierto (un id válido)', () => {
    const id = '9a1b2c3d-0000-4000-8000-000000000001'
    expect(validateInboxSearch({ v: 'groups', g: id })).toEqual({ v: 'groups', g: id })
    expect(validateInboxSearch({ v: 'groups', g: 'no-es-un-id' })).toEqual({ v: 'groups' })
    // El grupo solo vale dentro de la vista de grupos.
    expect(validateInboxSearch({ g: id })).toEqual({})
  })

  it('dos participantes distintos no se juntan en un álbum', () => {
    const photo = (id: string, key: string, sec: number): Message => ({
      id,
      conversationId: 'c',
      role: 'user',
      content: '',
      whatsappMessageId: id,
      tokensUsed: 0,
      createdAt: new Date(Date.UTC(2026, 11, 5, 15, 0, sec)).toISOString(),
      kind: 'image',
      media: {
        url: '/x.webp',
        mime: 'image/webp',
        size: null,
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
        voice: false,
        caption: null,
        transcript: null,
        status: 'ready',
      },
      groupAuthor: { key, name: key, phone: null, team: null, line: false },
    })
    const items = groupAlbums([
      photo('1', 'ana', 1),
      photo('2', 'pedro', 2),
      photo('3', 'ana', 3),
      photo('4', 'pedro', 4),
    ])
    expect(items.every((i) => i.kind === 'msg')).toBe(true)
  })

  it('el chip, la lista con autor y no leídos, y el hilo del grupo con su marca del copiloto', async () => {
    await renderInboxPage('/bandeja')
    const chip = await screen.findByRole('button', { name: /^Grupos/ })
    // Dos grupos con mensajes sin leer (el chip lo dice sin abrir la vista).
    await waitFor(() => expect(chip.textContent).toContain('2'))
    await userEvent.click(chip)
    const nav = await screen.findByRole('navigation', { name: 'Grupos de WhatsApp' })
    expect(within(nav).getByText('Asesores Horizonte · Medellín')).toBeTruthy()
    expect(within(nav).getByText('Mateo Arango: Yo abro 🙌')).toBeTruthy()
    expect(within(nav).getByText('Grupo del copiloto')).toBeTruthy()
    expect(within(nav).getByText('Martha Ospina: 📄 Acta asamblea marzo.pdf')).toBeTruthy()

    await userEvent.click(within(nav).getByText('Asesores Horizonte · Medellín'))
    const thread = await screen.findByRole(
      'region',
      { name: 'Mensajes de la conversación' },
      { timeout: 5000 },
    )
    await waitFor(() =>
      expect(within(thread).getAllByText('Mateo Arango').length).toBeGreaterThan(0),
    )
    expect(within(thread).getAllByText('Equipo').length).toBeGreaterThan(0)
    expect(within(thread).getByText(/Propuesta: Editar apartamento · Aplicada/)).toBeTruthy()
    expect(within(thread).getAllByText('Copiloto').length).toBeGreaterThan(0)
    // El Empleado IA no lee los grupos (aviso fijo) y el compositor escribe como la línea.
    expect(screen.getByText(/el Empleado IA no lee ni responde los grupos/)).toBeTruthy()
    expect(screen.getByRole('textbox')).toBeTruthy()
  })

  it('el panel del grupo muestra los participantes conocidos', async () => {
    await renderInboxPage('/bandeja?v=groups&g=9a1b2c3d-0000-4000-8000-000000000002')
    await userEvent.click(
      await screen.findByRole('button', { name: /Ver la información del grupo Propietarios/ }),
    )
    const panel = await screen.findByText(/Participantes conocidos \(3\)/)
    const section = panel.closest('section') as HTMLElement
    expect(within(section).getByText('Martha Ospina')).toBeTruthy()
    expect(within(section).getByText('Luz Elena Vélez')).toBeTruthy()
  })

  it('asesor: ve los grupos pero no la marca ni el enlace del copiloto', async () => {
    await renderInboxPage('/bandeja?v=groups&g=9a1b2c3d-0000-4000-8000-000000000001', 'agent')
    const thread = await screen.findByRole(
      'region',
      { name: 'Mensajes de la conversación' },
      { timeout: 5000 },
    )
    await waitFor(() =>
      expect(within(thread).getAllByText('Laura Gómez').length).toBeGreaterThan(0),
    )
    expect(within(thread).queryByText(/Propuesta:/)).toBeNull()
    expect(screen.queryByText('Grupo del copiloto')).toBeNull()
  })
})
