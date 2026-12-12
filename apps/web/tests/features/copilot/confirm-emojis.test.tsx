import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CopilotConfirmEmojis } from '@/features/copilot/confirm-emojis'
import { copilotHandlers } from '@/mocks/handlers/copilot'
import { renderWithRouter } from '../../support/utils'

/*
 * «Confirmar con emojis»: chips que se quitan, agregar de la paleta o
 * escrito, un emoji no puede estar en las dos listas, interruptores reacción / mensaje, vista
 * previa del resumen (chat directo y grupo), «Restaurar» y guardar con el mismo esquema de la API.
 */

const puts: unknown[] = []
const server = setupServer(
  http.put('*/v1/tenant/copilot/confirm', async ({ request }) => {
    const body = await request.json()
    puts.push(body)
    return HttpResponse.json({
      success: true,
      data: { config: body, updatedAt: new Date().toISOString() },
    })
  }),
  ...copilotHandlers,
)
beforeAll(() => server.listen())
afterAll(() => server.close())

const list = (name: string) => screen.getByRole('group', { name: new RegExp(name) })
const preview = () => screen.getByRole('region', { name: 'Vista previa del resumen' })

describe('Confirmar con emojis', () => {
  it('muestra los valores por defecto y la vista previa según el chat', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotConfirmEmojis />)
    await screen.findByText('Emojis que confirman')
    for (const e of ['👍', '✅', '✔️', '👌']) {
      expect(within(list('Emojis que confirman')).getByRole('img', { name: e })).toBeTruthy()
    }
    for (const e of ['👎', '❌', '🚫']) {
      expect(within(list('Emojis que cancelan')).getByRole('img', { name: e })).toBeTruthy()
    }
    expect(within(preview()).getByText(/reaccionar o responder con 👍 o 👎/)).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Grupo' }))
    expect(within(preview()).getByText(/citando este mensaje/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
  })

  it('quitar, agregar de la paleta y escrito; lo de la otra lista no se puede', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotConfirmEmojis />)
    await screen.findByText('Emojis que confirman')
    await user.click(screen.getByRole('button', { name: 'Quitar 👍 de «Emojis que confirman»' }))
    expect(within(list('Emojis que confirman')).queryByRole('img', { name: '👍' })).toBeNull()
    expect(within(preview()).getByText(/con ✅ o 👎/)).toBeTruthy()
    await user.click(
      screen.getByRole('button', { name: 'Agregar un emoji a «Emojis que confirman»' }),
    )
    await user.click(await screen.findByRole('button', { name: 'Agregar 🔥' }))
    expect(within(list('Emojis que confirman')).getByRole('img', { name: '🔥' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '✅ (ya está en una lista)' })).toBeTruthy()
    await user.type(screen.getByRole('textbox', { name: 'Otro emoji' }), '❌')
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    expect((await screen.findByRole('alert')).textContent).toContain('ya está en la otra lista')
    await user.clear(screen.getByRole('textbox', { name: 'Otro emoji' }))
    await user.type(screen.getByRole('textbox', { name: 'Otro emoji' }), 'si')
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    expect((await screen.findByRole('alert')).textContent).toContain('un solo emoji')
  })

  it('interruptores, guardar y restaurar', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotConfirmEmojis />)
    await screen.findByText('Emojis que confirman')
    await user.click(screen.getByRole('switch', { name: 'Aceptar como reacción' }))
    expect(within(preview()).getByText(/También vale responder con 👍 o 👎\./)).toBeTruthy()
    await user.click(screen.getByRole('switch', { name: 'Aceptar como mensaje de respuesta' }))
    expect(screen.getByText(/solo se confirma escribiendo SÍ o NO/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(puts.at(-1)).toMatchObject({ asReaction: false, asMessage: false }))
    await user.click(await screen.findByRole('button', { name: 'Restaurar' }))
    const reaction = screen.getByRole('switch', { name: 'Aceptar como reacción' })
    expect(reaction.getAttribute('aria-checked')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() =>
      expect(puts.at(-1)).toEqual({
        yes: ['👍', '✅', '✔️', '👌'],
        no: ['👎', '❌', '🚫'],
        asReaction: true,
        asMessage: true,
      }),
    )
  })
})
