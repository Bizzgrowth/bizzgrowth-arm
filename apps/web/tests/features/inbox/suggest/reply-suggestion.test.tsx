import {
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type InboxItem,
  type InboxMediaSettings,
  type Message,
  type MessageMedia,
} from '@inmobiliaria/contracts'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inboxItemsNow } from '@/mocks/handlers/inbox-tools'
import { RichComposer } from '../../../../src/features/inbox/composer/rich-composer'
import { InboxThreadProvider } from '../../../../src/features/inbox/messages/thread-provider'
import { VoiceMessage } from '../../../../src/features/inbox/messages/voice-message'
import { resetAutoSuggest } from '../../../../src/features/inbox/suggest/use-reply-suggestion'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

/*
 * Respuesta sugerida en la Bandeja: el botón pide el borrador, la tarjeta lo muestra con lo
 * que hay que confirmar y «Usar» lo pone en el cuadro de texto SIN enviarlo; «Otra» pide una nueva y
 * ✕ la descarta. La automática solo con el ajuste encendido y el chat tomado por ti. La nota
 * de voz larga del cliente muestra su resumen junto a la transcripción.
 */

const toastMock = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: toastMock }))

const ME = 'u1' // id de la sesión de pruebas (makeSession)
const CLIENT_MSG = '33333333-3333-4333-8333-333333333333'

const item = (over: Partial<InboxItem> = {}): InboxItem => {
  const base = inboxItemsNow().find((i) => i.lead.channel === 'whatsapp' && !i.blocked)
  if (!base) throw new Error('sin chat de WhatsApp en el mock')
  return { ...base, takenBy: null, status: 'active', ...over }
}

const msg = (conversationId: string, over: Partial<Message> = {}): Message => ({
  id: CLIENT_MSG,
  conversationId,
  role: 'user',
  content: '¿Cuánto vale el 204 y la administración?',
  whatsappMessageId: 'w1',
  tokensUsed: 0,
  createdAt: new Date().toISOString(),
  ...over,
})

const SUGGESTION = {
  text: 'El 204 está en *$380.000.000*.\n\n¿Te gustaría conocerlo el sábado?',
  gaps: ['administración del 204'],
  forMessageId: CLIENT_MSG,
  cached: false,
  usage: { used: 3, limit: 200 },
}

function setup(o: { settings?: Partial<InboxMediaSettings>; item?: InboxItem; status?: number }) {
  const it = o.item ?? item()
  const api = stubApi({
    'GET /v1/inbox/media-settings': () => ({
      body: { settings: { ...INBOX_MEDIA_SETTINGS_DEFAULTS, ...o.settings } },
    }),
    'GET /v1/conversations/:id/messages': () => ({
      body: { items: [msg(it.conversationId)], nextBefore: null },
    }),
    'POST /v1/conversations/:id/suggest-reply': () =>
      o.status
        ? {
            status: o.status,
            body: {
              success: false,
              error: {
                code: 'AI_SUGGEST_LIMIT',
                message: 'La inmobiliaria llegó al tope de 200 respuestas sugeridas de hoy.',
              },
            },
          }
        : { body: SUGGESTION },
  })
  renderWithSession(
    <InboxThreadProvider item={it} canWrite>
      <RichComposer item={it} reopen={false} />
    </InboxThreadProvider>,
    { role: 'agent' },
  )
  const posts = (path: RegExp) => api.calls.filter((c) => c.method === 'POST' && path.test(c.path))
  return { api, posts }
}

beforeEach(() => {
  resetAutoSuggest()
  localStorage.clear()
  for (const f of Object.values(toastMock)) f.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Bandeja › respuesta sugerida', () => {
  it('el botón pide el borrador; «Usar» lo pone en el cuadro de texto y no envía nada', async () => {
    const { posts } = setup({})
    const button = await screen.findByRole('button', { name: 'Sugerir respuesta' })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(button)
    expect(await screen.findByText(/está en \*\$380\.000\.000\*/)).toBeTruthy()
    expect(screen.getByText('administración del 204')).toBeTruthy()
    expect(screen.getByText('3 de 200 hoy')).toBeTruthy()
    expect(posts(/suggest-reply$/)[0]?.body).toEqual({ trigger: 'button', fresh: false })
    await userEvent.click(screen.getByRole('button', { name: /Usar/ }))
    const box = screen.getByRole('textbox', { name: 'Respuesta' }) as HTMLTextAreaElement
    expect(box.value).toBe(SUGGESTION.text)
    // Borrador: nada se envió (ni mensaje ni adjunto) y la tarjeta se cerró.
    expect(posts(/\/messages$|\/attachments$/)).toHaveLength(0)
    expect(screen.queryByRole('region', { name: 'Respuesta sugerida por la IA' })).toBeNull()
  })

  it('«Otra» pide una nueva (fresh) y ✕ la descarta', async () => {
    const { posts } = setup({})
    const button = await screen.findByRole('button', { name: 'Sugerir respuesta' })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(button)
    await userEvent.click(await screen.findByRole('button', { name: /Otra/ }))
    await waitFor(() => expect(posts(/suggest-reply$/)).toHaveLength(2))
    expect(posts(/suggest-reply$/)[1]?.body).toEqual({ trigger: 'button', fresh: true })
    await screen.findByText('administración del 204')
    await userEvent.click(screen.getByRole('button', { name: 'Descartar la sugerencia' }))
    expect(screen.queryByText('administración del 204')).toBeNull()
  })

  it('tope del día: el mensaje claro de la API, sin «Reintentar»', async () => {
    setup({ status: 429 })
    const button = await screen.findByRole('button', { name: 'Sugerir respuesta' })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(button)
    expect(await screen.findByText(/llegó al tope de 200 respuestas sugeridas/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Reintentar/ })).toBeNull()
  })

  it('automática: con el ajuste encendido y el chat tomado por ti, se pide sola una vez', async () => {
    const mine = item({ takenBy: { id: ME, name: 'Ana Gómez' } })
    const { posts } = setup({ settings: { ai_reply_suggest_on_take: true }, item: mine })
    await waitFor(() => expect(posts(/suggest-reply$/)).toHaveLength(1))
    expect(posts(/suggest-reply$/)[0]?.body).toEqual({ trigger: 'open', fresh: false })
    expect(await screen.findByText('administración del 204')).toBeTruthy()
  })

  it('sin el ajuste (por defecto) no gasta: solo el botón', async () => {
    const mine = item({ takenBy: { id: ME, name: 'Ana Gómez' } })
    const { posts } = setup({ item: mine })
    await screen.findByRole('button', { name: 'Sugerir respuesta' })
    await new Promise((r) => setTimeout(r, 50))
    expect(posts(/suggest-reply$/)).toHaveLength(0)
  })
})

describe('Bandeja › resumen de la nota de voz larga del cliente', () => {
  const media: MessageMedia = {
    url: '/media/t1/whatsapp/voz.ogg',
    mime: 'audio/ogg',
    size: 90_000,
    name: null,
    width: null,
    height: null,
    durationMs: 95_000,
    previewUrl: null,
    thumbUrl: null,
    posterUrl: null,
    playUrl: null,
    waveform: null,
    animated: false,
    voice: true,
    caption: null,
    transcript: 'Hola, quiero ver el 204 el sábado y que me manden las fotos.',
    aiSummary: '• Quiere ver el 204 el sábado\n\nPendientes:\n• Enviarle las fotos',
    status: 'ready',
  }

  it('muestra el resumen con sus pendientes antes de la transcripción', () => {
    render(<VoiceMessage media={media} mine={false} />)
    const summary = screen.getByText('Resumen de la nota de voz')
    const transcript = screen.getByText('Transcripción')
    expect(screen.getByText(/Enviarle las fotos/)).toBeTruthy()
    expect(summary.compareDocumentPosition(transcript) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('sin resumen, solo la transcripción', () => {
    render(<VoiceMessage media={{ ...media, aiSummary: null }} mine={false} />)
    expect(screen.queryByText('Resumen de la nota de voz')).toBeNull()
    expect(screen.getByText('Transcripción')).toBeTruthy()
  })
})
