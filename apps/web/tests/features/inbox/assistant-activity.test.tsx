import { act, screen, waitFor, within } from '@testing-library/react'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeAllTraces } from '@/components/shared/assistant-activity/turn-trace'
// Trazas de ejemplo del modo mocks.
import '@/mocks/handlers/assistant-activity'
import { messages } from '@/mocks/handlers/crm-seed'
import { allItems, inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxRichHandlers } from '@/mocks/handlers/inbox-rich'
import { inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadConversationHandlers } from '@/mocks/handlers/lead-conversations'
import { leadHandlers } from '@/mocks/handlers/leads'
import { FakeEventSource } from '../../support/fake-event-source'
import { renderInboxPage } from '../../support/inbox-page-render'

/*
 * En la Bandeja, en vivo y solo para el equipo: «Empleado IA está pensando…» con el paso
 * («buscando propiedades…») y «escribiendo…», en la fila de la lista y bajo el último mensaje del
 * hilo; se apaga al llegar su mensaje o con `paused`. Y la traza plegada bajo su respuesta.
 */

const server = setupServer(
  ...inboxToolHandlers,
  ...inboxHandlers,
  ...leadConversationHandlers,
  ...inboxRichHandlers,
  ...leadHandlers,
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
  // La lista y el hilo son virtuales: jsdom no mide, se le dan alturas.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(80)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(2000)
})

const sse = () => {
  const [s] = FakeEventSource.live()
  if (!s) throw new Error('sin conexión en vivo')
  return s
}
const typing = (conversationId: string, data: Record<string, unknown>) =>
  act(() => sse().emitEvent('conversation.typing', { conversationId, ...data }))

afterEach(() => closeAllTraces())

describe('Empleado IA en vivo en la Bandeja', () => {
  it('fila: pensando → buscando propiedades → escribiendo → se apaga al llegar su mensaje', async () => {
    await renderInboxPage()
    const row = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-inbox-row]')
      if (!el) throw new Error('sin fila')
      return el
    })
    const item = allItems().find((i) => i.conversationId === row.dataset.inboxRow)
    if (!item) throw new Error('sin chat')
    act(() => sse().open())
    typing(item.conversationId, { actor: 'assistant', state: 'thinking' })
    expect(within(row).getByText('Empleado IA está pensando')).toBeTruthy()
    typing(item.conversationId, {
      actor: 'assistant',
      state: 'thinking',
      step: 'search_properties',
    })
    expect(within(row).getByText('Empleado IA está buscando propiedades')).toBeTruthy()
    typing(item.conversationId, { actor: 'assistant', state: 'composing' })
    expect(within(row).getByText('Empleado IA está escribiendo')).toBeTruthy()
    // Llegó su mensaje: se apaga (sin esperar el `paused`).
    act(() =>
      sse().emitEvent('message.created', {
        id: crypto.randomUUID(),
        conversationId: item.conversationId,
        leadId: item.lead.id,
        role: 'assistant',
        preview: 'Listo',
      }),
    )
    expect(within(row).queryByText(/Empleado IA está/)).toBeNull()
    // El del cliente tiene prioridad en la fila; `paused` apaga el del Empleado IA.
    typing(item.conversationId, { actor: 'assistant', state: 'thinking' })
    typing(item.conversationId, { actor: 'customer', state: 'composing' })
    expect(within(row).getByText('escribiendo')).toBeTruthy()
    typing(item.conversationId, { actor: 'customer', state: 'paused' })
    expect(within(row).getByText('Empleado IA está pensando')).toBeTruthy()
    typing(item.conversationId, { actor: 'assistant', state: 'paused' })
    expect(within(row).queryByText(/Empleado IA está/)).toBeNull()
  })

  it('hilo: el indicador bajo el último mensaje y la traza plegada sobre la respuesta', async () => {
    const item = allItems().find((i) =>
      messages.some((m) => m.conversationId === i.conversationId && m.assistantTrace),
    )
    if (!item) throw new Error('sin chats con traza')
    await renderInboxPage(`/bandeja?c=${item.conversationId}`)
    const thread = await screen.findByRole(
      'region',
      { name: 'Mensajes de la conversación' },
      { timeout: 5000 },
    )
    act(() => sse().open())
    typing(item.conversationId, { actor: 'assistant', state: 'thinking', step: 'check_agenda' })
    // Esperas amplias: con la máquina cargada (suite completa) 1 s no alcanzaba.
    const status = await within(thread).findByRole('status', {}, { timeout: 5000 })
    expect(status.textContent).toContain('Empleado IA está revisando la agenda')
    typing(item.conversationId, { actor: 'assistant', state: 'paused' })
    // Se espera el repintado (con la máquina cargada no es inmediato).
    await waitFor(() => expect(within(thread).queryByRole('status')).toBeNull(), {
      timeout: 5000,
    })

    // La traza aparece PLEGADA en el hilo. Abrir, cerrar y su contenido los cubre
    // turn-trace.test.tsx: en happy-dom el hilo virtualizado mide filas con tamaños simulados y, al
    // expandir, a veces saca la fila de la ventana pintada (en un navegador real se mide bien).
    const fold = await within(thread).findAllByRole(
      'button',
      { name: /Pensó \d+ s · \d pasos?/ },
      { timeout: 5000 },
    )
    expect(fold.length).toBeGreaterThan(0)
    for (const b of fold) expect(b.getAttribute('aria-expanded')).toBe('false')
  })
})
