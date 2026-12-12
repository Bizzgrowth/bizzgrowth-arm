import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxItemsNow, inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadHandlers } from '@/mocks/handlers/leads'
import BlockedDialog from '../../../src/features/inbox/components/blocked-dialog'
import { ContactPanel } from '../../../src/features/inbox/components/contact-panel'
import { useQuickReplies } from '../../../src/features/inbox/components/quick-reply-menu'
import { renderInRouter } from '../../support/inbox-render'

/*
 * Perfil del contacto (info según la vía, pestañas Multimedia / Documentos / Enlaces,
 * acciones con permisos), lista de bloqueados con desbloqueo y respuestas rápidas con "/".
 */

const server = setupServer(...inboxToolHandlers, ...inboxHandlers, ...leadHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const whatsappItem = () => {
  const item = inboxItemsNow().find(
    (i) => i.lead.channel === 'whatsapp' && i.route?.provider === 'evolution' && !i.blocked,
  )
  if (!item) throw new Error('sin chat de WhatsApp en el mock')
  return item
}

describe('Perfil del contacto', () => {
  it('muestra la info de la vía y las pestañas Multimedia, Documentos y Enlaces', async () => {
    const item = whatsappItem()
    await renderInRouter(() => (
      <ContactPanel item={item} canWrite onClose={() => {}} onDeleted={() => {}} />
    ))
    expect(await screen.findByText('Buscando apartamento en Medellín 🏡')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ficha del lead/ })).toBeTruthy()
    const tabs = screen.getByRole('tablist')
    expect(within(tabs).getByRole('tab', { name: /Multimedia/ })).toBeTruthy()
    expect(await screen.findAllByRole('img', { name: 'Foto del inmueble' })).toHaveLength(3)
    await userEvent.click(within(tabs).getByRole('tab', { name: /Documentos/ }))
    expect(await screen.findByText('certificado-laboral.pdf')).toBeTruthy()
    await userEvent.click(within(tabs).getByRole('tab', { name: /Enlaces/ }))
    expect(await screen.findByText(/arm\.example\.com/)).toBeTruthy()
  })

  it('bloquear pide confirmación, explica qué pasa y marca el perfil', async () => {
    const item = whatsappItem()
    await renderInRouter(() => (
      <ContactPanel item={item} canWrite onClose={() => {}} onDeleted={() => {}} />
    ))
    await userEvent.click(await screen.findByRole('button', { name: 'Bloquear contacto' }))
    const dialog = await screen.findByRole('dialog', { name: '¿Bloquear este contacto?' })
    expect(within(dialog).getByText(/También se bloquea en WhatsApp/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bloquear' }))
    expect(await screen.findByText(/^Bloqueado/)).toBeTruthy()
  })

  it('sin permiso de escritura: sin bloquear, etiquetas ni eliminar (paridad con la API)', async () => {
    const item = whatsappItem()
    await renderInRouter(
      () => <ContactPanel item={item} canWrite={false} onClose={() => {}} onDeleted={() => {}} />,
      'read_only',
    )
    expect(await screen.findByRole('button', { name: /Fijar chat|Desfijar chat/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Bloquear/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Eliminar chat' })).toBeNull()
  })
})

describe('Contactos bloqueados', () => {
  it('lista los bloqueados de la línea y permite desbloquear', async () => {
    await renderInRouter(() => <BlockedDialog open onOpenChange={() => {}} title="Bloqueados" />)
    const list = await screen.findByRole('list')
    const rows = within(list).getAllByRole('listitem')
    expect(rows.length).toBeGreaterThan(0)
    const first = rows[0]
    if (!first) throw new Error('sin filas')
    await userEvent.click(within(first).getByRole('button', { name: 'Desbloquear' }))
    await waitFor(() => expect(screen.queryAllByRole('listitem').length).toBeLessThan(rows.length))
  })
})

function Composer({ onInsert }: { onInsert: (t: string) => void }) {
  const quick = useQuickReplies('/sal', 'Laura Pérez', onInsert)
  return (
    <div>
      <input aria-label="caja" onKeyDown={(e) => quick.onKeyDown(e)} />
      {quick.menu}
    </div>
  )
}

describe('Respuestas rápidas', () => {
  it('"/" abre la lista filtrada y Enter inserta con las variables reemplazadas', async () => {
    const onInsert = vi.fn()
    await renderInRouter(() => <Composer onInsert={onInsert} />)
    const box = await screen.findByRole('listbox', { name: 'Respuestas rápidas' })
    expect(within(box).getByText('/saludo')).toBeTruthy()
    await userEvent.type(screen.getByRole('textbox', { name: 'caja' }), '{Enter}')
    expect(onInsert).toHaveBeenCalledWith(
      expect.stringMatching(/^Hola Laura, soy Ana de Inmobiliaria Sol\./),
    )
  })
})
