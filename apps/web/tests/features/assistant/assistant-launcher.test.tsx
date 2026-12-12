import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ASSISTANT_STORAGE_KEY,
  getAssistantState,
  resetAssistantStore,
} from '../../../src/features/assistant/store'
import { SHORTCUT_GROUPS } from '../../../src/features/shell/shortcuts'
import {
  CHAT_URL,
  chatWindow,
  historyHandlers,
  launcher,
  ok,
  questionInput,
  renderPanel,
} from '../../support/assistant'

/*
 * el asistente IA es una burbuja flotante en TODO el panel (antes vivía solo en el
 * dashboard). Abre una ventana no modal que conserva la conversación al cerrar y al navegar.
 */

const server = setupServer(...historyHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
beforeEach(() => {
  localStorage.clear()
  resetAssistantStore()
})

async function openWithClick() {
  const user = userEvent.setup()
  await user.click(launcher())
  const input = await questionInput()
  return { user, input }
}

describe('Burbuja del asistente IA', () => {
  it('aparece en cualquier página del panel, cerrada y sin descargar el chat', async () => {
    await renderPanel('admin', '/leads')
    const button = launcher()
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.getAttribute('aria-label')).toBe('Abrir el asistente IA')
    // El chat es diferido: no se monta hasta la primera apertura.
    expect(chatWindow()).toBeNull()
    // La burbuja va en un portal a <body>, fuera del contenedor con `transform` de la página.
    expect(button.closest('[data-app-shell]')).toBeNull()
  })

  it('el rol de solo lectura también la tiene (dashboard:chat)', async () => {
    await renderPanel('read_only')
    expect(launcher()).toBeTruthy()
  })

  it('clic abre una ventana no modal con foco en la pregunta; Escape la cierra y el foco vuelve', async () => {
    await renderPanel()
    const { user, input } = await openWithClick()
    const win = chatWindow()
    expect(win?.getAttribute('role')).toBe('dialog')
    expect(win?.getAttribute('aria-modal')).toBeNull()
    expect(win?.inert).toBe(false)
    expect(launcher().getAttribute('aria-expanded')).toBe('true')
    expect(launcher().getAttribute('aria-controls')).toBe('asistente-ia')
    await waitFor(() => expect(document.activeElement).toBe(input))
    // La página sigue usable: el contenido no queda inerte.
    expect(document.querySelector('[data-app-shell]')?.hasAttribute('inert')).toBe(false)

    await user.keyboard('{Escape}')
    expect(getAssistantState().open).toBe(false)
    expect(chatWindow()?.inert).toBe(true)
    expect(document.activeElement).toBe(launcher())
  })

  it('Ctrl/⌘ + J abre y cierra; aparece en el diálogo de atajos', async () => {
    await renderPanel()
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true })
    expect(await questionInput()).toBeTruthy()
    expect(launcher().getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(window, { key: 'J', metaKey: true })
    expect(launcher().getAttribute('aria-expanded')).toBe('false')
    const labels = SHORTCUT_GROUPS.flatMap((g) => g.items.map((i) => i.label))
    expect(labels).toContain('Abrir o cerrar el asistente IA')
  })

  it('recuerda abierto y tamaño por navegador', async () => {
    await renderPanel()
    const { user } = await openWithClick()
    await user.click(screen.getByRole('button', { name: 'Ampliar la ventana' }))
    expect(JSON.parse(localStorage.getItem(ASSISTANT_STORAGE_KEY) ?? '{}')).toEqual({
      open: true,
      size: 'expanded',
    })
    expect(document.documentElement.dataset.assistant).toBe('expanded')
    expect(screen.getByRole('button', { name: 'Reducir la ventana' })).toBeTruthy()
  })

  it('navegar entre páginas no pierde la conversación ni el texto a medio escribir', async () => {
    server.use(
      http.post(CHAT_URL, () =>
        ok({ response: 'Tienes 12 leads nuevos.', query: null, columns: [], rows: [] }),
      ),
    )
    const { navigate } = await renderPanel()
    const { user, input } = await openWithClick()
    await user.type(input, 'leads nuevos{Enter}')
    expect(await screen.findByText('Tienes 12 leads nuevos.')).toBeTruthy()
    await user.type(input, 'y las citas de')

    await navigate('/appointments')
    expect(await screen.findByRole('heading', { name: 'Citas' })).toBeTruthy()
    expect(screen.getByText('Tienes 12 leads nuevos.')).toBeTruthy()
    expect((await questionInput()).value).toBe('y las citas de')

    // Cerrar y volver a abrir tampoco la pierde.
    await user.click(screen.getByRole('button', { name: 'Cerrar el asistente' }))
    await user.click(launcher())
    expect(screen.getByText('Tienes 12 leads nuevos.')).toBeTruthy()
    expect((await questionInput()).value).toBe('y las citas de')
  })

  it('si la respuesta llega con el chat cerrado, la burbuja muestra «respuesta nueva»', async () => {
    server.use(
      http.post(CHAT_URL, async () => {
        await delay(150)
        return ok({ response: 'Listo.', query: null, columns: [], rows: [] })
      }),
    )
    await renderPanel()
    const { user, input } = await openWithClick()
    await user.type(input, 'hola{Enter}')
    await act(async () => {
      fireEvent.keyDown(window, { key: 'j', ctrlKey: true })
    })
    await waitFor(() =>
      expect(launcher().getAttribute('aria-label')).toBe('Abrir el asistente IA (respuesta nueva)'),
    )
    await user.click(launcher())
    expect(launcher().getAttribute('aria-label')).toBe('Cerrar el asistente IA')
  })

  it('sugerencias según la página: en /leads, preguntas de leads', async () => {
    await renderPanel('admin', '/leads/abc')
    await openWithClick()
    expect(await screen.findByText('Sugerencias para Leads')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Leads calificados sin cita agendada' })).toBeTruthy()
  })
})
