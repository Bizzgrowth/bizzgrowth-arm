import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { API_BASE } from '@/lib/env'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { PendingChat } from '../../../src/features/inbox/components/pending-chat'
import { renderInRouter } from '../../support/inbox-render'

/*
 * Chat nuevo abierto sin mensaje (como WhatsApp): no existe hasta enviar el primero; al enviar
 * se crea (POST /v1/inbox/new-chat) y se abre el chat real.
 */

let created = 0
const server = setupServer(...inboxToolHandlers, ...inboxHandlers)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  created = 0
})
afterAll(() => server.close())

describe('Chat nuevo provisional', () => {
  it('no registra nada hasta enviar; al enviar crea el chat y lo abre', async () => {
    server.use(
      http.post(`${API_BASE}/v1/inbox/new-chat`, async (info) => {
        created++
        const body = (await info.request.json()) as { text?: string; phone: string }
        expect(body.text).toBe('Hola, te escribe Ana')
        const res = await fetch(info.request.clone())
        return res.ok ? res : HttpResponse.error()
      }),
    )
    const onCreated = vi.fn()
    await renderInRouter(() => (
      <PendingChat
        draft={{ phone: '+573125557788', name: 'Laura' }}
        onCancel={() => {}}
        onCreated={onCreated}
      />
    ))
    expect(await screen.findByText('Aún no hay mensajes')).toBeTruthy()
    // No se registra como lead al enviar, sino cuando la persona responda.
    expect(screen.getByText(/se registrará como lead cuando responda/)).toBeTruthy()
    expect(created).toBe(0)
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Primer mensaje' }),
      'Hola, te escribe Ana',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Enviar mensaje' }))
    await waitFor(() => expect(created).toBe(1))
  })
})
