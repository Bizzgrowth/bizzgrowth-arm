import type { AssistantResume, InboxItem } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inboxItemsNow } from '@/mocks/handlers/inbox-tools'
import { AssistantSwitch } from '../../../src/features/inbox/components/assistant-switch'
import { resumeNotice } from '../../../src/features/inbox/mutations'
import { renderWithSession, stubApi } from '../settings/test-helpers'

/*
 * Al encender el Empleado IA en un chat que atendía una persona, el panel avisa qué hará con
 * lo pendiente del cliente: «va a responder el mensaje pendiente» (toast agrupado), el aviso suave
 * de antigüedad si el mensaje es viejo, o solo la confirmación de siempre.
 */

const toastMock = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: toastMock }))

const pausedItem = (): InboxItem => {
  const item = inboxItemsNow().find((i) => i.lead.channel === 'whatsapp' && !i.blocked)
  if (!item) throw new Error('sin chat de WhatsApp en el mock')
  return { ...item, botPaused: true, botPausedReason: 'taken', takenBy: null }
}

beforeEach(() => {
  toastMock.success.mockReset()
  toastMock.info.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

async function turnOn(resume: AssistantResume) {
  const item = pausedItem()
  const api = stubApi({
    'POST /v1/conversations/:id/release': () => ({
      body: { ...item, botPaused: false, botPausedReason: null, assistantResume: resume },
    }),
  })
  renderWithSession(<AssistantSwitch item={item} />, { role: 'agent' })
  await userEvent.click(screen.getByRole('switch', { name: 'Empleado IA apagado' }))
  await waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true))
}

describe('aviso al devolverle el chat al Empleado IA', () => {
  it('lo último es del cliente: «El Empleado IA va a responder el mensaje pendiente»', async () => {
    await turnOn({ action: 'reply', reason: null, hours: 0 })
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith(
        'El Empleado IA va a responder el mensaje pendiente',
      ),
    )
    expect(toastMock.info).not.toHaveBeenCalled()
  })

  it('mensaje viejo: aviso suave con las horas', async () => {
    await turnOn({ action: 'stale', reason: null, hours: 30 })
    await waitFor(() =>
      expect(toastMock.info).toHaveBeenCalledWith(
        'El último mensaje del cliente tiene 30 h: el Empleado IA esperará a que vuelva a escribir',
      ),
    )
    expect(toastMock.success).not.toHaveBeenCalled()
  })

  it('nada pendiente (o una regla lo impide): solo la confirmación de siempre', () => {
    for (const reason of ['answered', 'blocked', 'window_closed'] as const) {
      expect(resumeNotice({ action: 'none', reason, hours: null })).toEqual({
        kind: 'success',
        text: 'Conversación devuelta al Empleado IA',
      })
    }
  })
})
