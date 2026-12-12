import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CopilotSection } from '@/features/copilot/copilot-section'
import { copilotHandlers } from '@/mocks/handlers/copilot'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { settingsHandlers } from '@/mocks/handlers/settings'
import { renderWithRouter } from '../../support/utils'

/*
 * Permisos de imágenes POR PERSONA del copiloto («Crear y editar imágenes con IA» y
 * «Analizar imágenes»), apagados por defecto: en cada fila (inmediatos, optimistas) con su costo
 * aproximado, el aviso de que sin «hacer cambios» no puede guardarlas, y en «Agregar persona».
 */

const patches: unknown[] = []
const posts: unknown[] = []
const server = setupServer(
  http.patch('*/v1/tenant/copilot/members/:id', async ({ request }) => {
    patches.push(await request.clone().json())
    return undefined
  }),
  http.post('*/v1/tenant/copilot/members', async ({ request }) => {
    posts.push(await request.clone().json())
    return undefined
  }),
  ...copilotHandlers,
  ...platformAiHandlers,
  ...settingsHandlers,
)
beforeAll(() => server.listen())
afterAll(() => server.close())

const rowOf = async (name: string) =>
  (await screen.findByRole('switch', { name: new RegExp(`Copiloto para ${name}`) })).closest(
    'li',
  ) as HTMLElement

describe('permisos de imágenes de cada persona', () => {
  it('cada fila muestra los dos permisos con su costo; apagados por defecto', async () => {
    await renderWithRouter(<CopilotSection />)
    const laura = await rowOf('Laura Gómez')
    const create = within(laura).getByRole('switch', {
      name: 'Laura Gómez: Crear y editar imágenes con IA',
    })
    expect(create.getAttribute('aria-checked')).toBe('true')
    expect(within(laura).getByText(/US\$ 0,034–0,05 por imagen/)).toBeTruthy()
    expect(within(laura).getByText(/Solo texto: centavos/)).toBeTruthy()
    const carolina = await rowOf('Carolina Pérez')
    for (const name of ['Crear y editar imágenes con IA', 'Analizar imágenes']) {
      const s = within(carolina).getByRole('switch', { name: `Carolina Pérez: ${name}` })
      expect(s.getAttribute('aria-checked')).toBe('false')
    }
    // Apagada la persona, sus permisos no se pueden tocar.
    const off = await rowOf('Practicante')
    expect(
      within(off).getByRole('switch', { name: 'Practicante: Analizar imágenes' }),
    ).toHaveProperty('disabled', true)
  })

  it('celular: las explicaciones van plegadas tras «Qué hace cada una» y se pueden abrir', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    const laura = await rowOf('Laura Gómez')
    const hint = within(laura).getByText(/Generar, retocar y embellecer fotos/)
    expect(hint.className).toContain('hidden')
    const toggle = within(laura).getByRole('button', { name: 'Qué hace cada una' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await user.click(toggle)
    expect(hint.className).not.toContain('hidden')
    expect(
      within(laura)
        .getByRole('button', { name: 'Ocultar qué hace cada una' })
        .getAttribute('aria-expanded'),
    ).toBe('true')
  })

  it('sin «hacer cambios» avisa que no podrá guardarlas; el cambio es inmediato', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    const andres = await rowOf('Andrés Pérez')
    expect(within(andres).getByText(/para guardarlas en una publicación necesita/)).toBeTruthy()
    const analyze = within(andres).getByRole('switch', { name: 'Andrés Pérez: Analizar imágenes' })
    await user.click(analyze)
    expect(analyze.getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(patches.at(-1)).toEqual({ canAnalyze: true }))
  })

  it('«Agregar persona» trae los dos permisos apagados y los envía al autorizar', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotSection />)
    await rowOf('Laura Gómez')
    await user.click(screen.getByRole('button', { name: 'Agregar persona' }))
    const form = screen.getByRole('group', { name: 'Imágenes con IA' })
    const create = within(form).getByRole('switch', { name: 'Crear y editar imágenes con IA' })
    expect(create.getAttribute('aria-checked')).toBe('false')
    await user.click(create)
    expect(within(form).getByText(/para guardarlas en una publicación necesita/)).toBeTruthy()
    await user.type(screen.getByRole('textbox', { name: 'Nombre' }), 'Sofía')
    await user.type(screen.getByRole('textbox', { name: 'Celular de WhatsApp' }), '3005550199')
    const submit = within(form.closest('form') as HTMLElement).getByRole('button', {
      name: 'Autorizar',
    })
    await user.click(submit)
    await waitFor(() =>
      expect(posts.at(-1)).toMatchObject({ name: 'Sofía', canImages: true, canAnalyze: false }),
    )
  })
})
