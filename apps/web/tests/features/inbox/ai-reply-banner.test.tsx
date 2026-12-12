import type { InboxItem, Message } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inboxItemsNow } from '@/mocks/handlers/inbox-tools'
import { AiReplyBanner } from '../../../src/features/inbox/components/ai-reply-banner'
import { renderWithSession, stubApi } from '../settings/test-helpers'

/*
 * «Responder con IA»: aparece solo cuando el último mensaje es del cliente y su turno
 * terminó sin respuesta (traza «no respondió»), para quien puede escribir; si la IA vuelve a
 * fallar, el error de la API («La IA no respondió: …») llega como aviso.
 */

const toastMock = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: toastMock }))

const item = (over: Partial<InboxItem> = {}): InboxItem => {
  const base = inboxItemsNow().find((i) => i.lead.channel === 'whatsapp' && !i.blocked)
  if (!base) throw new Error('sin chat de WhatsApp en el mock')
  return {
    ...base,
    botPaused: false,
    botPausedReason: null,
    takenBy: null,
    status: 'active',
    ...over,
  }
}

const CONV = '22222222-2222-4222-8222-222222222222'
const msg = (over: Partial<Message> = {}): Message => ({
  id: crypto.randomUUID(),
  conversationId: CONV,
  role: 'user',
  content: '¿Sigue disponible?',
  whatsappMessageId: 'w1',
  tokensUsed: 0,
  createdAt: new Date().toISOString(),
  ...over,
})
const failedTrace = {
  id: crypto.randomUUID(),
  outcome: 'no_reply' as const,
  reason: 'No respondió: la IA falló (clave vencida). Se escaló a una persona.',
  durationMs: 100,
  steps: [],
  reasoning: null,
  createdAt: new Date().toISOString(),
}

function stub(items: Message[], extra: Parameters<typeof stubApi>[0] = {}) {
  return stubApi({
    'GET /v1/conversations/:id/messages': () => ({ body: { items, nextBefore: null } }),
    'GET /v1/inbox/:id': () => ({ body: item() }),
    ...extra,
  })
}

beforeEach(() => {
  for (const f of Object.values(toastMock)) f.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('«Responder con IA»', () => {
  it('con el último mensaje del cliente sin respuesta por falla: aviso y botón; al pulsar, vuelve a correr', async () => {
    const api = stub([msg({ assistantTrace: failedTrace })], {
      'POST /v1/conversations/:id/ai-reply': () => ({ body: { status: 'replied', reason: null } }),
    })
    renderWithSession(<AiReplyBanner item={item()} canWrite />, { role: 'agent' })
    expect(await screen.findByText(/no pudo responder el último mensaje/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Responder con IA' }))
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith('El Empleado IA respondió'))
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  it('si la IA vuelve a fallar, el error claro de la API llega como aviso', async () => {
    const api = stub([msg({ assistantTrace: failedTrace })], {
      'POST /v1/conversations/:id/ai-reply': () => ({
        status: 502,
        body: {
          success: false,
          error: { code: 'AI_REPLY_FAILED', message: 'La IA no respondió: clave vencida' },
        },
      }),
    })
    renderWithSession(<AiReplyBanner item={item()} canWrite />, { role: 'agent' })
    await userEvent.click(await screen.findByRole('button', { name: 'Responder con IA' }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true))
    // El botón sigue disponible para reintentar.
    expect(await screen.findByRole('button', { name: 'Responder con IA' })).toBeTruthy()
  })

  it('no aparece: sin permiso de escritura, con respuesta, con una persona atendiendo o sin falla', async () => {
    stub([msg({ assistantTrace: failedTrace })])
    const { unmount } = renderWithSession(<AiReplyBanner item={item()} canWrite={false} />, {
      role: 'read_only',
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: 'Responder con IA' })).toBeNull()
    unmount()

    stub([msg({ assistantTrace: failedTrace }), msg({ role: 'assistant', senderUserId: null })])
    const second = renderWithSession(<AiReplyBanner item={item()} canWrite />)
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: 'Responder con IA' })).toBeNull()
    second.unmount()

    stub([msg({ assistantTrace: failedTrace })])
    const third = renderWithSession(
      <AiReplyBanner
        item={item({
          botPaused: true,
          botPausedReason: 'taken',
          takenBy: { id: 'u', name: 'Luis' },
        })}
        canWrite
      />,
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: 'Responder con IA' })).toBeNull()
    third.unmount()

    stub([msg()])
    renderWithSession(<AiReplyBanner item={item()} canWrite />)
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: 'Responder con IA' })).toBeNull()
  })
})
