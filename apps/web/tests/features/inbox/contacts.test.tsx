import type { InboxCounts, LeadListItem, Paginated } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { API_BASE } from '@/lib/env'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { contactLeads } from '@/mocks/handlers/inbox-state'
import { inboxItemsNow, inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadHandlers } from '@/mocks/handlers/leads'
import { ContactPanel } from '../../../src/features/inbox/components/contact-panel'
import { InboxFilters } from '../../../src/features/inbox/components/inbox-filters'
import { InboxRow } from '../../../src/features/inbox/components/inbox-row'
import { listQuery } from '../../../src/features/inbox/queries'
import { validateInboxSearch } from '../../../src/features/inbox/search'
import { renderInRouter } from '../../support/inbox-render'

/*
 * El lead nace cuando la persona responde. En la Bandeja, el chat que abrió el equipo con
 * alguien que aún no responde lleva «Contacto · aún no responde», tiene su cápsula «Sin
 * respuesta» y su perfil dice que se registra como lead cuando responda. Leads no lo lista.
 */

const server = setupServer(...inboxToolHandlers, ...inboxHandlers, ...leadHandlers)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  contactLeads.clear()
})
afterAll(() => server.close())

const COUNTS: InboxCounts = {
  all: 7,
  unread: 2,
  mine: 1,
  escalated: 1,
  paused: 2,
  archived: 0,
  blocked: 0,
  contacts: 3,
  spam: 0,
}

const firstWhatsapp = () => {
  const item = inboxItemsNow().find((i) => i.lead.channel === 'whatsapp' && !i.blocked)
  if (!item) throw new Error('sin chat de WhatsApp en el mock')
  return item
}

describe('Bandeja: contactos que aún no responden', () => {
  it('la fila lleva «Contacto · aún no responde» solo si aún no es lead', async () => {
    const lead = firstWhatsapp()
    const contact = { ...lead, lead: { ...lead.lead, isContact: true } }
    const { unmount } = await renderInRouter(() => (
      <InboxRow item={contact} selected={false} onOpen={() => {}} />
    ))
    const badge = await screen.findByText('Contacto · aún no responde')
    expect(badge.closest('[title]')?.getAttribute('title')).toBe(
      'Se registra como lead cuando responda',
    )
    unmount()
    await renderInRouter(() => <InboxRow item={lead} selected={false} onOpen={() => {}} />)
    expect(screen.queryByText('Contacto · aún no responde')).toBeNull()
  })

  it('cápsula «Sin respuesta» con su conteo; filtra por `contacts=true`', async () => {
    const onChange = vi.fn()
    await renderInRouter(() => (
      <InboxFilters search={{}} counts={COUNTS} numbers={[]} labels={[]} onChange={onChange} />
    ))
    const group = screen.getByRole('group', { name: 'Filtrar conversaciones' })
    const chip = within(group).getByRole('button', { name: /Sin respuesta/ })
    expect(chip.textContent).toContain('3')
    await userEvent.click(chip)
    expect(onChange).toHaveBeenCalledWith({ f: 'contacts', label: undefined })
    expect(validateInboxSearch({ f: 'contacts' })).toEqual({ f: 'contacts' })
    expect(listQuery({ f: 'contacts' })).toMatchObject({ contacts: 'true' })
    expect(listQuery({ f: 'unread' }).contacts).toBeUndefined()
  })

  it('el perfil dice que todavía no es lead y enlaza a la ficha del contacto', async () => {
    const lead = firstWhatsapp()
    contactLeads.add(lead.lead.id)
    const item = { ...lead, lead: { ...lead.lead, isContact: true } }
    await renderInRouter(() => (
      <ContactPanel item={item} canWrite onClose={() => {}} onDeleted={() => {}} />
    ))
    expect(await screen.findByText(/Se registra como lead cuando responda/)).toBeTruthy()
    expect(screen.getAllByText('Contacto · aún no responde').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByRole('link', { name: /Ficha del contacto/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Ficha del lead/ })).toBeNull()
  })

  it('Leads no lista contactos (lista y tablero)', async () => {
    const lead = firstWhatsapp()
    const get = async <T,>(path: string) =>
      ((await (await fetch(`${API_BASE}/v1${path}`)).json()) as { data: T }).data
    const before = await get<Paginated<LeadListItem>>('/leads?pageSize=100')
    expect(before.items.map((i) => i.id)).toContain(lead.lead.id)
    contactLeads.add(lead.lead.id)
    const after = await get<Paginated<LeadListItem>>('/leads?pageSize=100')
    expect(after.items.map((i) => i.id)).not.toContain(lead.lead.id)
    const board = await get<{ columns: { items: { id: string }[] }[] }>('/leads/board')
    expect(board.columns.flatMap((c) => c.items.map((i) => i.id))).not.toContain(lead.lead.id)
  })
})
