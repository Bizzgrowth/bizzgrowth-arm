import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { copilotHistoryHandlers } from '@/mocks/handlers/copilot-history'
import { conversations, leads } from '@/mocks/handlers/crm-seed'
import { allItems, inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxRichHandlers } from '@/mocks/handlers/inbox-rich'
import { inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadConversationHandlers } from '@/mocks/handlers/lead-conversations'
import { leadHandlers } from '@/mocks/handlers/leads'
import { dividerText, shortDate } from '../../../src/features/inbox/messages/conversation-divider'
import { validateInboxSearch } from '../../../src/features/inbox/search'
import { FakeEventSource } from '../../support/fake-event-source'
import { renderInboxPage } from '../../support/inbox-page-render'

/*
 * UN CHAT POR PERSONA en la Bandeja: el contacto que volvió a escribir tras cerrarse su
 * conversación sale una sola vez, su hilo trae las dos con el separador «Conversación cerrada… ·
 * Nueva conversación…», y la vista «Copiloto» (solo administradores) lista los chats del equipo con
 * el copiloto y abre el hilo de solo lectura con las propuestas y su estado.
 */

const server = setupServer(
  ...inboxToolHandlers,
  ...inboxHandlers,
  ...leadConversationHandlers,
  ...inboxRichHandlers,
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
  // La lista y el hilo son virtuales: happy-dom no mide, se le dan alturas.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(80)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(4000)
})

/** El lead de la semilla con una conversación cerrada y otra vigente. */
function returning() {
  const lead = leads[1]
  if (!lead) throw new Error('sin lead')
  const convs = conversations.filter((c) => c.leadId === lead.id)
  const old = convs.find((c) => c.status === 'closed')
  const current = convs.find((c) => c.status !== 'closed')
  if (!old || !current) throw new Error('la semilla no tiene las dos conversaciones')
  return { lead, old, current }
}

describe('separador entre conversaciones', () => {
  it('«Conversación cerrada el 29 nov» / «Nueva conversación · 30 nov»', () => {
    const now = new Date('2026-12-05T15:00:00.000Z')
    const text = dividerText(
      { createdAt: '2026-11-29T18:00:00.000Z' },
      {
        id: 'a',
        status: 'closed',
        startedAt: '2026-11-29T15:00:00.000Z',
        endedAt: '2026-11-29T23:00:00.000Z',
      },
      { createdAt: '2026-11-30T15:00:00.000Z' },
      now,
    )
    expect(text).toEqual({
      closed: 'Conversación cerrada el 29 nov',
      opened: 'Nueva conversación · 30 nov',
    })
    // Sin cierre registrado (p. ej. fusión de leads): «anterior», con la fecha de su último mensaje.
    expect(
      dividerText(
        { createdAt: '2026-11-29T18:00:00.000Z' },
        undefined,
        { createdAt: '2026-11-30T15:00:00.000Z' },
        now,
      ).closed,
    ).toBe('Conversación anterior · hasta el 29 nov')
    expect(shortDate('2025-03-02T15:00:00.000Z', now)).toBe('2 mar 2025')
  })
})

describe('un chat por persona', () => {
  it('la lista muestra al contacto una vez y su hilo trae las dos conversaciones', async () => {
    const { lead, old, current } = returning()
    expect(allItems().filter((i) => i.lead.id === lead.id)).toHaveLength(1)
    // Un enlace viejo (`?c=` de la conversación cerrada) abre la vigente.
    const { router } = await renderInboxPage(`/bandeja?c=${old.id}`)
    await waitFor(() => expect((router.state.location.search as { c?: string }).c).toBe(current.id))
    await waitFor(() => {
      const rows = document.querySelectorAll('[data-inbox-row]')
      const mine = [...rows].filter((r) => r.textContent?.includes(lead.name ?? '∅'))
      expect(mine).toHaveLength(1)
    })
    const thread = await screen.findByRole(
      'region',
      { name: 'Mensajes de la conversación' },
      { timeout: 5000 },
    )
    const divider = await within(thread).findByRole('separator', {}, { timeout: 5000 })
    expect(divider.textContent).toMatch(/Conversación cerrada el \d+ \w+/)
    expect(divider.textContent).toMatch(/Nueva conversación · \d+ \w+/)
    expect(
      within(thread).getByText('Dos habitaciones, pero lo estoy pensando. Les escribo luego'),
    ).toBeTruthy()
  })
})

describe('Bandeja › Copiloto', () => {
  it('la URL acepta la vista y el chat del copiloto (lo demás se descarta)', () => {
    expect(validateInboxSearch({ v: 'copilot', cp: '120363000000000501@g.us' })).toEqual({
      v: 'copilot',
      cp: '120363000000000501@g.us',
    })
    expect(validateInboxSearch({ v: 'otra', cp: 'x@g.us' })).toEqual({})
    expect(validateInboxSearch({ v: 'copilot', cp: 'chat inválido!' })).toEqual({ v: 'copilot' })
  })

  it('el admin ve el chip, la lista y el hilo de solo lectura con las propuestas', async () => {
    await renderInboxPage('/bandeja')
    await userEvent.click(await screen.findByRole('button', { name: 'Copiloto' }))
    const list = await screen.findByRole('list', { name: 'Conversaciones con el copiloto' })
    expect(within(list).getAllByText('Equipo · Copiloto').length).toBe(3)
    await userEvent.click(within(list).getByText('Laura Gómez'))
    const thread = await screen.findByRole('list', { name: 'Mensajes con el copiloto' })
    expect(within(thread).getByText('¿Qué citas tengo mañana?')).toBeTruthy()
    expect(
      within(thread).getByRole('article', { name: /Editar apartamento \(Aplicada\)/ }),
    ).toBeTruthy()
    expect(within(thread).getByRole('article', { name: /Agregar fotos \(Aplicada\)/ })).toBeTruthy()
    expect(within(thread).getByText('Foto recibida · no se guardó')).toBeTruthy()
    // Solo lectura: sin compositor ni acciones sobre los mensajes.
    expect(screen.getByText(/Solo lectura: al copiloto se le escribe desde WhatsApp/)).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: /mensaje/i })).toBeNull()
    // El grupo: el intento de alguien no autorizado, sin texto.
    await userEvent.click(within(list).getByText('Asesores Horizonte'))
    expect(await screen.findByText(/Intento ignorado · Cliente curioso/)).toBeTruthy()
  })

  it('asesor y solo lectura no ven el chip; la URL de la vista los deja en la Bandeja normal', async () => {
    await renderInboxPage('/bandeja?v=copilot', 'agent')
    await screen.findByRole('button', { name: 'Todas' })
    expect(screen.queryByRole('button', { name: 'Copiloto' })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Conversaciones con el copiloto' })).toBeNull()
  })
})
