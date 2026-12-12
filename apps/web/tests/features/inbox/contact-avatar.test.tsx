import type { InboxItem } from '@inmobiliaria/contracts'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxAvatarHandlers } from '@/mocks/handlers/inbox-avatars'
import { inboxRichHandlers } from '@/mocks/handlers/inbox-rich'
import { inboxItemsNow, inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadHandlers } from '@/mocks/handlers/leads'
import { avatarSrc } from '../../../src/components/shared/contact-avatar/avatar-src'
import { ContactAvatar } from '../../../src/components/shared/contact-avatar/contact-avatar'
import { ContactPanel } from '../../../src/features/inbox/components/contact-panel'
import { InboxConversation } from '../../../src/features/inbox/components/inbox-conversation'
import { InboxRow } from '../../../src/features/inbox/components/inbox-row'
import { contactInitials, initials } from '../../../src/lib/utils'
import { renderInRouter } from '../../support/inbox-render'

/*
 * Foto de perfil del contacto en toda la Bandeja: fila de la lista, cabecera del chat y
 * «Info. del contacto» (con visor en grande), respaldo a iniciales (nunca «?» si hay nombre o
 * número) y paridad con la API (solo lectura no recibe fotos).
 */

const server = setupServer(
  ...inboxAvatarHandlers,
  ...inboxRichHandlers,
  ...inboxToolHandlers,
  ...inboxHandlers,
  ...leadHandlers,
)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

const BASE: InboxItem = {
  conversationId: '11111111-1111-4111-8111-111111111111',
  lead: {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Juan Pérez',
    phone: '+573001234567',
    channelHandle: null,
    channel: 'whatsapp',
    assignedTo: null,
    isContact: false,
    avatarUrl: null,
  },
  lastMessage: {
    preview: 'Hola',
    role: 'user',
    at: new Date().toISOString(),
    deliveryStatus: null,
  },
  unread: false,
  botPaused: false,
  botPausedReason: null,
  escalated: false,
  takenBy: null,
  window: { state: 'open', closesAt: null, action: 'reply', reopenSentAt: null },
  status: 'active',
  route: null,
  pinned: false,
  archived: false,
  blocked: false,
  labels: [],
  startedByAdvisor: false,
  spam: null,
}
const withLead = (lead: Partial<InboxItem['lead']>): InboxItem => ({
  ...BASE,
  lead: { ...BASE.lead, ...lead },
})

const withPhoto = () => {
  const item = inboxItemsNow().find((i) => i.lead.avatarUrl && !i.blocked)
  if (!item) throw new Error('el mock no tiene chats con foto')
  return item
}

/** Texto del avatar sin foto (el mismo cálculo que pinta `ContactAvatar`). */
const avatarText = (item: InboxItem) =>
  contactInitials({
    name: item.lead.name,
    handle: item.lead.channelHandle,
    phone: item.lead.phone,
  })

describe('respaldo a iniciales (sin «?»)', () => {
  it('iniciales del nombre; si no hay letras, los 2 últimos dígitos; sin nada, vacío', () => {
    expect(avatarText(BASE)).toBe('JP')
    expect(avatarText(withLead({ name: '+57 300 123 4567' }))).toBe('67')
    expect(avatarText(withLead({ name: null }))).toBe('67')
    expect(avatarText(withLead({ name: '🏠', phone: '+57••••••89' }))).toBe('89')
    expect(avatarText(withLead({ name: null, phone: null, channelHandle: '@sofi.home' }))).toBe('S')
    expect(avatarText(withLead({ name: null, phone: null }))).toBe('')
    expect(initials('12345')).toBe('')
  })

  it('la URL de la API se resuelve bajo /api; los data URL quedan igual', () => {
    expect(avatarSrc('/v1/inbox/x/avatar?v=1')).toBe('/api/v1/inbox/x/avatar?v=1')
    expect(avatarSrc('data:image/jpeg;base64,AAA')).toBe('data:image/jpeg;base64,AAA')
    expect(avatarSrc(null)).toBeNull()
  })

  it('sin foto: iniciales o dígitos y, sin datos, una silueta (nunca «?»)', async () => {
    const { container } = await renderInRouter(() => (
      <>
        <ContactAvatar contact={withLead({ name: '+57 300 123 4567' }).lead} />
        <ContactAvatar contact={withLead({ name: null, phone: null }).lead} />
      </>
    ))
    expect(container.textContent).toContain('67')
    expect(container.textContent).not.toContain('?')
    expect(container.querySelectorAll('svg').length).toBeGreaterThan(1)
    expect(container.querySelector('img')).toBeNull()
  })
})

describe('foto en la lista y la cabecera', () => {
  it('la fila muestra la foto guardada (perezosa, tamaño fijo) y vuelve a iniciales si falla', async () => {
    const item = withLead({ avatarUrl: `/v1/inbox/${BASE.conversationId}/avatar?v=abc` })
    const { container } = await renderInRouter(() => (
      <InboxRow item={item} selected={false} onOpen={() => {}} />
    ))
    const img = container.querySelector('img[data-contact-photo]') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(`/api/v1/inbox/${BASE.conversationId}/avatar?v=abc`)
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('width')).toBe('40')
    expect(img.getAttribute('alt')).toBe('')
    // Las iniciales quedan debajo (sin salto mientras llega) y vuelven solas si la foto falla.
    expect(container.textContent).toContain('JP')
    fireEvent.error(img)
    await waitFor(() => expect(container.querySelector('img[data-contact-photo]')).toBeNull())
    expect(container.textContent).toContain('JP')
  })

  it('la cabecera del chat lleva la misma foto', async () => {
    const item = withPhoto()
    await renderInRouter(() => (
      <InboxConversation
        item={item}
        canWrite
        onBack={() => {}}
        onOpenPanel={() => {}}
        panelOpen={false}
      />
    ))
    const header = await screen.findByRole('button', { name: `Ver el perfil de ${item.lead.name}` })
    const img = header.querySelector('img[data-contact-photo]')
    expect(img?.getAttribute('src')).toBe(avatarSrc(item.lead.avatarUrl))
  })
})

describe('Info. del contacto con visor', () => {
  it('la foto se abre en grande y se cierra con Esc', async () => {
    const item = withPhoto()
    await renderInRouter(() => (
      <ContactPanel item={item} canWrite onClose={() => {}} onDeleted={() => {}} />
    ))
    const open = await screen.findByRole('button', {
      name: /^Ver la foto de perfil de .+ en grande$/,
    })
    await waitFor(() =>
      expect(within(open).getByRole('img').getAttribute('src')).toMatch(/avatar\?size=full&v=/),
    )
    await userEvent.click(open)
    const viewer = await screen.findByRole('dialog', { name: /^Foto de perfil de/ })
    expect(viewer).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /^Foto de perfil de/ })).toBeNull(),
    )
  })

  it('solo lectura: sin foto ni visor (la API no la entrega a quien ve contactos enmascarados)', async () => {
    const admin = withPhoto()
    await renderInRouter(
      () => (
        <ContactPanel
          item={{ ...admin, lead: { ...admin.lead, avatarUrl: null } }}
          canWrite={false}
          onClose={() => {}}
          onDeleted={() => {}}
        />
      ),
      'read_only',
    )
    // Perfil ya cargado (la info de la vía QR) y aun así sin foto ni botón del visor.
    expect(await screen.findByText('Buscando apartamento en Medellín 🏡')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /en grande$/ })).toBeNull()
    expect(document.querySelector('img[data-lightbox-photo]')).toBeNull()
  })
})
