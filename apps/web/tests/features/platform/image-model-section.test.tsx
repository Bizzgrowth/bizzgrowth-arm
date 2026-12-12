import { aiImageRoutingSchema } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ImageModelSection } from '@/features/platform/ai/image-model-section'
import { api } from '@/lib/api-client'
import { platformHandlers } from '@/mocks/handlers/platform'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { renderWithRouter } from '../../support/utils'

/*
 * Consola › IA › «Modelo para imágenes» (aparte de la cadena de texto): sin modelo avisa que
 * las imágenes no funcionan y ofrece la sugerencia; principal y respaldo con su precio por imagen;
 * «Verificar y guardar» manda la cadena y muestra el motivo si la API dice que un modelo no responde.
 */

const puts: unknown[] = []
const server = setupServer(
  http.put('*/platform/ai/image-routing', async ({ request }) => {
    puts.push(await request.clone().json())
    return undefined
  }),
  ...platformAiHandlers,
  ...platformHandlers,
)
const ROOT = '0b7c9e1a-3d5f-4a2c-8e6b-9f1d3a5c7e90'

beforeAll(() => server.listen())
afterAll(() => server.close())
beforeEach(() => {
  localStorage.setItem(
    'inmo-mock-db-v2',
    JSON.stringify({ sessionUserId: ROOT, users: [{ id: ROOT, platformAdmin: true }] }),
  )
})

describe('consola › IA › Modelo para imágenes', () => {
  it('el mock cumple el contrato', async () => {
    const data = await api.get('/platform/ai/image-routing', { schema: aiImageRoutingSchema })
    expect(data.source).toBe('none')
    expect(data.suggested).toEqual(['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image'])
  })

  it('sin modelo avisa, usa la sugerencia y la verifica al guardar', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<ImageModelSection />)
    expect(await screen.findByText(/las imágenes con IA no funcionan/)).toBeTruthy()
    expect(screen.getByText(/SynthID/)).toBeTruthy()
    const save = screen.getByRole('button', { name: 'Verificar y guardar' })
    expect(save).toHaveProperty('disabled', true)
    await user.click(screen.getByRole('button', { name: 'Usar la sugerencia' }))
    expect(screen.getAllByText(/0,0336 por imagen \(1K\)/).length).toBeGreaterThan(0)
    await user.click(save)
    await waitFor(() =>
      expect(puts.at(-1)).toEqual({
        models: ['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image'],
      }),
    )
    expect(await screen.findByRole('button', { name: 'Quitar modelo' })).toBeTruthy()
    expect(screen.queryByText(/las imágenes con IA no funcionan/)).toBeNull()
  })

  it('si un modelo no responde, muestra el motivo de la API', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<ImageModelSection />)
    await user.click(await screen.findByRole('combobox', { name: 'Modelo principal' }))
    await user.click(await screen.findByRole('option', { name: /Nano Banana 2\.1/ }))
    await user.click(screen.getByRole('combobox', { name: 'Modelo de respaldo' }))
    const broken = await screen.findByRole('option', { name: /imagen-5-preview/ })
    expect(broken.getAttribute('aria-disabled')).toBe('true')
    await user.click(await screen.findByRole('option', { name: /Gemini 3 Pro Image/ }))
    await user.click(screen.getByRole('button', { name: 'Verificar y guardar' }))
    await waitFor(() =>
      expect(puts.at(-1)).toEqual({ models: ['gemini-nano-banana-2.1', 'gemini-3-pro-image'] }),
    )
    // Espera la respuesta (la verificación tarda) antes de seguir editando.
    await screen.findByRole('button', { name: 'Verificar y guardar' }, { timeout: 3000 })
    server.use(
      http.put('*/platform/ai/image-routing', () =>
        HttpResponse.json(
          {
            success: false,
            error: { code: 'BAD_REQUEST', message: 'El modelo x no respondió con la clave' },
          },
          { status: 400 },
        ),
      ),
    )
    await user.click(await screen.findByRole('combobox', { name: 'Modelo de respaldo' }))
    await user.click(await screen.findByRole('option', { name: 'Sin respaldo' }))
    await user.click(screen.getByRole('button', { name: 'Verificar y guardar' }))
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(/no respondió con la clave/)).toBeTruthy()
  })
})
