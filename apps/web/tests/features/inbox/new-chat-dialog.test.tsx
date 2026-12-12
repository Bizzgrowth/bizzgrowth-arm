import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadHandlers } from '@/mocks/handlers/leads'
import { NewChatDialog } from '../../../src/features/inbox/components/new-chat-dialog'
import { renderInRouter } from '../../support/inbox-render'

/*
 * "Nuevo chat": comprueba el número antes de nada (comprobando → sin WhatsApp / listo /
 * ya existe / Meta con plantilla) y solo crea al enviar con la autorización declarada.
 * Mock: los números que terminan en 0000 no tienen WhatsApp; en 1111 la línea es de Meta.
 */

const server = setupServer(...inboxToolHandlers, ...inboxHandlers, ...leadHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

async function open() {
  const onOpened = vi.fn()
  const onOpenPending = vi.fn()
  await renderInRouter(() => (
    <NewChatDialog open onOpenChange={() => {}} onOpened={onOpened} onOpenPending={onOpenPending} />
  ))
  const dialog = await screen.findByRole('dialog', { name: 'Nuevo chat de WhatsApp' })
  const phone = within(dialog).getByRole('textbox', { name: /Número de WhatsApp/ })
  return { dialog, phone, onOpened, onOpenPending }
}

describe('Nuevo chat', () => {
  it('número sin WhatsApp: lo dice y no deja enviar', async () => {
    const { dialog, phone } = await open()
    await userEvent.type(phone, '3005550000')
    expect(await within(dialog).findByText(/Comprobando que tenga/)).toBeTruthy()
    expect(await within(dialog).findByText(/Este número no tiene WhatsApp/)).toBeTruthy()
    expect(within(dialog).getByText(/No se creó ningún chat/)).toBeTruthy()
    expect(
      (within(dialog).getByRole('button', { name: 'Enviar mensaje' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('listo: pide el mensaje y la autorización; al enviar abre el chat nuevo', async () => {
    const { dialog, phone, onOpened } = await open()
    await userEvent.type(phone, '3125557788')
    expect(await within(dialog).findByText('Tiene WhatsApp.')).toBeTruthy()
    // Nace el chat; la persona se registra como lead cuando responda.
    expect(within(dialog).getByText(/Se registrará como lead cuando responda/)).toBeTruthy()
    expect(within(dialog).queryByText(/se registra como lead a tu nombre/)).toBeNull()
    const send = within(dialog).getByRole('button', { name: 'Enviar mensaje' }) as HTMLButtonElement
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Primer mensaje/ }),
      'Hola, te escribe Ana',
    )
    expect(send.disabled).toBe(true)
    await userEvent.click(within(dialog).getByRole('checkbox'))
    expect(send.disabled).toBe(false)
    await userEvent.click(send)
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1))
  })

  it('el mensaje es opcional (como WhatsApp): sin mensaje «Abrir chat» abre uno provisional sin registrar nada', async () => {
    const { dialog, phone, onOpened, onOpenPending } = await open()
    await userEvent.type(phone, '3125557799')
    expect(await within(dialog).findByText('Tiene WhatsApp.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('checkbox'))
    const openBtn = within(dialog).getByRole('button', { name: 'Abrir chat' }) as HTMLButtonElement
    expect(openBtn.disabled).toBe(false)
    await userEvent.click(openBtn)
    expect(onOpenPending).toHaveBeenCalledTimes(1)
    expect(onOpenPending.mock.calls[0]?.[0]).toMatchObject({
      phone: expect.stringContaining('3125557799'),
    })
    expect(onOpened).not.toHaveBeenCalled()
  })

  it('API de Meta: explica que no se puede comprobar antes y envía la plantilla', async () => {
    const { dialog, phone } = await open()
    await userEvent.type(phone, '3125551111')
    expect(await within(dialog).findByText(/La API de Meta no deja comprobarlo antes/)).toBeTruthy()
    expect(within(dialog).getByText(/Se enviará la plantilla aprobada/)).toBeTruthy()
    expect(within(dialog).queryByRole('textbox', { name: /Primer mensaje/ })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Enviar plantilla' })).toBeTruthy()
  })
})
