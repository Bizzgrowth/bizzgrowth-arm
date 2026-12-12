import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeAllTraces } from '@/components/shared/assistant-activity/turn-trace'
import { copilotHistoryHandlers } from '@/mocks/handlers/copilot-history'
import { properties } from '@/mocks/handlers/crm-seed'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxRichHandlers } from '@/mocks/handlers/inbox-rich'
import { inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { FakeEventSource } from '../../support/fake-event-source'
import { renderInboxPage } from '../../support/inbox-page-render'

/*
 * El hilo del copiloto en la Bandeja se ve COMO UN CHAT de clientes: cabecera con la persona
 * (celular enmascarado, nivel, usuario del equipo, conectada), fotos con el visor y el enlace a la
 * ficha, la foto no guardada con su aviso, la nota de voz con su transcripción, la propuesta como
 * tarjeta (antes → después, fotos, quién confirmó) y la TRAZA DE LA IA plegada bajo cada pedido
 * (regla E5), también la del descarte del filtro. La lista dice el tipo de lo último.
 */

const server = setupServer(
  ...inboxToolHandlers,
  ...inboxHandlers,
  ...inboxRichHandlers,
  ...copilotHistoryHandlers,
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  closeAllTraces()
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
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(4000)
})

const DIRECT = 'directo:7d0f2c1a-0000-4000-8000-0000000000c1'
const GROUP = '120363000000000501@g.us'
const open = async (chat: string) => {
  await renderInboxPage(`/bandeja?v=copilot&cp=${encodeURIComponent(chat)}`)
  return screen.findByRole('list', { name: 'Mensajes con el copiloto' })
}

describe('Bandeja › Copiloto como un chat', () => {
  it('la cabecera muestra a la persona: celular enmascarado, nivel, usuario y conectada', async () => {
    await open(DIRECT)
    const header = screen.getByRole('region', { name: 'Copiloto: Laura Gómez' })
    const facts = within(header)
    expect(facts.getByText('+57••••••01')).toBeTruthy()
    expect(facts.getByText('Consultar y hacer cambios')).toBeTruthy()
    expect(facts.getByText('Usuario del equipo: Laura Gómez')).toBeTruthy()
    expect(facts.getByText('Conectado')).toBeTruthy()
  })

  it('fotos con el visor y el enlace a la ficha; la no guardada lo dice', async () => {
    const thread = await open(DIRECT)
    const t = within(thread)
    expect(t.getAllByRole('button', { name: 'Ampliar foto' }).length).toBeGreaterThanOrEqual(3)
    const prop = properties[0]
    const links = t.getAllByRole('link', { name: new RegExp(prop?.title ?? '') })
    expect(links[0]?.getAttribute('href')).toBe(`/properties/${prop?.id}`)
    expect(t.getByText('Foto recibida · no se guardó')).toBeTruthy()
    // La foto que envió el copiloto, con su pie.
    expect(t.getByText(/Foto 1 de 12 \(portada\)/)).toBeTruthy()
  })

  it('la nota de voz se oye y trae su transcripción', async () => {
    const thread = await open(DIRECT)
    const t = within(thread)
    expect(t.getAllByText('Transcripción').length).toBeGreaterThanOrEqual(1)
    expect(
      t.getByText('Súbele el precio al apartamento de El Poblado a 800 millones, por favor'),
    ).toBeTruthy()
  })

  it('la propuesta es una tarjeta: antes → después, fotos y quién confirmó', async () => {
    const thread = await open(DIRECT)
    const price = within(thread).getByRole('article', { name: /Editar apartamento \(Aplicada\)/ })
    const card = within(price)
    expect(card.getByText('Precio de venta')).toBeTruthy()
    expect(card.getByText('$780.000.000')).toBeTruthy()
    expect(card.getByText('$800.000.000')).toBeTruthy()
    expect(card.getByText(/Confirmada por Laura Gómez/)).toBeTruthy()
    expect(card.getByRole('link', { name: /Ver ficha/ })).toBeTruthy()
    const photos = within(thread).getByRole('article', { name: /Agregar fotos \(Aplicada\)/ })
    const list = within(photos).getByRole('list', { name: 'Fotos de la propuesta' })
    expect(within(list).getAllByRole('button', { name: /Agregar foto \d/ })).toHaveLength(2)
  })

  it('la traza de la IA va plegada bajo el pedido y se abre con sus pasos', async () => {
    const thread = await open(DIRECT)
    const voice = within(thread).getByRole('button', { name: /Pensó 5 s · 4 pasos/ })
    expect(voice.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(voice)
    expect(within(thread).getByText('Transcribió la nota de voz')).toBeTruthy()
    expect(within(thread).getByText(/gemini-2.5-flash · 2.992 tokens/)).toBeTruthy()
    // La que falló: reintento con su motivo y el error con su código.
    await userEvent.click(within(thread).getByRole('button', { name: /Pensó 7 s · 3 pasos/ }))
    expect(within(thread).getByText('Motivo ai_invalid: unknown_ref')).toBeTruthy()
    expect(within(thread).getByText(/código ai_invalid · etapa ai/)).toBeTruthy()
    expect(within(thread).getAllByText(/no se envió por WhatsApp/).length).toBe(2)
  })

  it('en el grupo: el descarte del filtro (con la persona) y el intento ignorado', async () => {
    const thread = await open(GROUP)
    const t = within(thread)
    expect(t.getByText('Ana Torres')).toBeTruthy()
    await userEvent.click(t.getByRole('button', { name: /Descartado por el filtro/ }))
    expect(t.getByText(/no_permission/)).toBeTruthy()
    expect(t.getByText(/Intento ignorado · Cliente curioso/)).toBeTruthy()
  })

  it('el video para estados se ve como video, con su pie', async () => {
    const thread = await open(DIRECT)
    const t = within(thread)
    expect(t.getByRole('button', { name: 'Reproducir video de 0:22' })).toBeTruthy()
    expect(t.getByText(/listo para tu estado o un reel/)).toBeTruthy()
  })

  it('la lista dice el tipo de lo último («🎙️ Nota de voz»)', async () => {
    await open(DIRECT)
    const list = screen.getByRole('list', { name: 'Conversaciones con el copiloto' })
    expect(within(list).getByText('🎙️ Nota de voz')).toBeTruthy()
  })
})
