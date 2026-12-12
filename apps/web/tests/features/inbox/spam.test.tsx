import type { InboxCounts, InboxItem } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inboxItemsNow } from '@/mocks/handlers/inbox-tools'
import { InboxFilters } from '../../../src/features/inbox/components/inbox-filters'
import { InboxRow } from '../../../src/features/inbox/components/inbox-row'
import { SpamBanner } from '../../../src/features/inbox/components/spam-banner'
import { listQuery } from '../../../src/features/inbox/queries'
import { validateInboxSearch } from '../../../src/features/inbox/search'
import { renderWithSession, stubApi } from '../settings/test-helpers'

/*
 * Bandeja › «Spam»: chip con su conteo (y en la URL), etiqueta «Spam» en la fila en vez de
 * «Empleado IA en pausa», el motivo en el chat y «No es spam» (solo quien puede escribir).
 */

const toastMock = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: toastMock }))

const spamItem = (): InboxItem => {
  const item = inboxItemsNow().find((i) => i.lead.channel === 'whatsapp' && !i.blocked)
  if (!item) throw new Error('sin chat de WhatsApp en el mock')
  return {
    ...item,
    botPaused: true,
    botPausedReason: 'spam',
    takenBy: null,
    spam: {
      category: 'scam',
      detail: 'enlace acortado que esconde el destino (bit.ly), premio o sorteo',
      source: 'detector',
      at: new Date().toISOString(),
    },
  }
}

const COUNTS: InboxCounts = {
  all: 4,
  unread: 0,
  mine: 0,
  escalated: 0,
  paused: 0,
  archived: 0,
  blocked: 0,
  contacts: 0,
  spam: 2,
}

beforeEach(() => {
  toastMock.success.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('Bandeja › Spam', () => {
  it('el filtro va en la URL y en la consulta de la API', () => {
    expect(validateInboxSearch({ f: 'spam' }).f).toBe('spam')
    expect(listQuery({ f: 'spam' })).toMatchObject({ spam: 'true' })
    expect(listQuery({}).spam).toBeUndefined()
  })

  it('chip «Spam» con su conteo; al tocarlo cambia el filtro', async () => {
    const onChange = vi.fn()
    renderWithSession(
      <InboxFilters search={{}} counts={COUNTS} numbers={[]} labels={[]} onChange={onChange} />,
      { role: 'agent' },
    )
    const chip = screen.getByRole('button', { name: /Spam/ })
    expect(chip.textContent).toContain('2')
    await userEvent.click(chip)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ f: 'spam' }))
  })

  it('la fila dice «Spam» (no «Empleado IA en pausa») con el motivo al pasar el mouse', () => {
    const item = spamItem()
    renderWithSession(<InboxRow item={item} selected={false} onOpen={() => {}} />, {
      role: 'agent',
    })
    const badge = screen.getByText('Spam')
    expect(badge.closest('[title]')?.getAttribute('title')).toBe(item.spam?.detail)
    expect(screen.queryByText('Empleado IA en pausa')).toBeNull()
  })

  it('el chat muestra el motivo y «No es spam» lo reactiva', async () => {
    const item = spamItem()
    const api = stubApi({
      'POST /v1/conversations/:id/not-spam': () => ({
        body: {
          ...item,
          botPaused: false,
          botPausedReason: null,
          spam: null,
          assistantResume: { action: 'reply', reason: null, hours: 0 },
        },
      }),
    })
    renderWithSession(<SpamBanner item={item} canWrite />, { role: 'agent' })
    expect(screen.getByText(/Marcado como spam · Posible estafa/)).toBeTruthy()
    expect(screen.getByText(/Enlace acortado que esconde el destino/)).toBeTruthy()
    expect(screen.getByText(/Lo detectó el filtro de spam/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'No es spam' }))
    await waitFor(() =>
      expect(api.calls.some((c) => c.method === 'POST' && c.path.includes('/not-spam'))).toBe(true),
    )
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith(
        'Listo, no es spam: el Empleado IA va a responder lo pendiente',
      ),
    )
  })

  it('solo lectura ve el motivo pero no el botón; sin marca no se muestra nada', () => {
    const item = spamItem()
    const { unmount } = renderWithSession(<SpamBanner item={item} canWrite={false} />, {
      role: 'read_only',
    })
    expect(screen.getByText(/Marcado como spam/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'No es spam' })).toBeNull()
    unmount()
    renderWithSession(<SpamBanner item={{ ...item, spam: null }} canWrite />, { role: 'agent' })
    expect(screen.queryByText(/Marcado como spam/)).toBeNull()
  })
})
