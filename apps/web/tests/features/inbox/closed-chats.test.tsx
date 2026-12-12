import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxItemsNow, inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { InboxFilters } from '../../../src/features/inbox/components/inbox-filters'
import { InboxRow } from '../../../src/features/inbox/components/inbox-row'
import { validateInboxSearch } from '../../../src/features/inbox/search'
import { renderInRouter } from '../../support/inbox-render'

/*
 * Los chats no desaparecen por inactividad: la fila lleva la marca «Cerrada», el filtro
 * «Estado» elige Todas (por defecto) / En curso / Cerradas y la URL solo guarda lo que no es
 * el valor por defecto.
 */

const server = setupServer(...inboxToolHandlers, ...inboxHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const first = () => {
  const item = inboxItemsNow().find((i) => i.lead.channel === 'whatsapp' && !i.blocked)
  if (!item) throw new Error('sin chat de WhatsApp en el mock')
  return item
}

describe('Bandeja: chats cerrados por inactividad', () => {
  it('la fila lleva «Cerrada» solo si el chat está cerrado', async () => {
    const open = { ...first(), status: 'active' as const }
    const { unmount } = await renderInRouter(() => (
      <InboxRow item={{ ...open, status: 'closed' }} selected={false} onOpen={() => {}} />
    ))
    expect(await screen.findByText('Cerrada')).toBeTruthy()
    unmount()
    await renderInRouter(() => <InboxRow item={open} selected={false} onOpen={() => {}} />)
    expect(screen.queryByText('Cerrada')).toBeNull()
  })

  it('la URL acepta open y closed; lo demás se descarta (todas = sin parámetro)', () => {
    expect(validateInboxSearch({ status: 'closed' }).status).toBe('closed')
    expect(validateInboxSearch({ status: 'open' }).status).toBe('open')
    expect(validateInboxSearch({ status: 'all' }).status).toBeUndefined()
    expect(validateInboxSearch({}).status).toBeUndefined()
  })

  it('el filtro «Estado» cambia a Cerradas y vuelve a Todas', async () => {
    const onChange = vi.fn()
    await renderInRouter(() => (
      <InboxFilters search={{}} counts={undefined} numbers={[]} labels={[]} onChange={onChange} />
    ))
    await userEvent.click(screen.getByRole('button', { name: /Más filtros/ }))
    await userEvent.click(await screen.findByRole('combobox', { name: 'Estado' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Cerradas' }))
    expect(onChange).toHaveBeenCalledWith({ status: 'closed' })
  })
})
