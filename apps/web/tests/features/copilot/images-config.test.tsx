import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CopilotImagesConfigCard } from '@/features/copilot/images-config'
import { copilotHandlers } from '@/mocks/handlers/copilot'
import { settingsHandlers } from '@/mocks/handlers/settings'
import { renderWithRouter } from '../../support/utils'

/*
 * «Imágenes con IA» en Configuración › Notificaciones › Copiloto del equipo: uso de hoy y
 * precio por imagen, interruptor, topes con validación en vivo, aviso «Foto editada con IA» de la
 * ficha pública (va por el PATCH de la inmobiliaria) y un solo «Guardar».
 */

const puts: unknown[] = []
const patches: unknown[] = []
const server = setupServer(
  http.put('*/v1/tenant/copilot/images', async ({ request }) => {
    const body = await request.json()
    puts.push(body)
    return HttpResponse.json({
      success: true,
      data: {
        config: body,
        updatedAt: new Date().toISOString(),
        usedToday: 7,
        costTodayUsd: 0.2352,
        usdPerImage: 0.0336,
      },
    })
  }),
  http.patch('*/v1/tenant', async ({ request }) => {
    patches.push(await request.clone().json())
    return undefined
  }),
  ...copilotHandlers,
  ...settingsHandlers,
)
beforeAll(() => server.listen())
afterAll(() => server.close())

const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement

describe('Imágenes con IA', () => {
  it('muestra el uso de hoy, el precio por imagen, la política y los valores guardados', async () => {
    await renderWithRouter(<CopilotImagesConfigCard />)
    const usage = await screen.findByRole('region', { name: 'Uso de hoy' })
    expect(within(usage).getByText('7 de 100')).toBeTruthy()
    expect(within(usage).getByText(/US\$ 0,034/)).toBeTruthy()
    expect(within(usage).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('7')
    expect(screen.getByRole('switch', { name: 'Permitir imágenes con IA' })).toBeTruthy()
    expect(field('Por persona al día').value).toBe('20')
    expect(field('Por inmobiliaria al día').value).toBe('100')
    expect(field('Fotos por envío').value).toBe('40')
    expect(field('Días de las vistas previas').value).toBe('30')
    // El tope de videos para estados, en su bloque (no depende del interruptor de imágenes).
    const videos = screen.getByRole('region', { name: 'Videos para estados y reels' })
    expect(within(videos).getByText(/sin IA ni costo por video/)).toBeTruthy()
    expect(field('Videos por inmobiliaria al día').value).toBe('10')
    const policy = screen.getByRole('region', { name: 'Qué se puede pedir' })
    expect(within(policy).getByText(/Amoblado virtual/)).toBeTruthy()
    expect(within(policy).getByText(/ocultar defectos/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
  })

  it('valida en vivo: fuera de rango no se puede guardar', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotImagesConfigCard />)
    await screen.findByRole('region', { name: 'Uso de hoy' })
    await user.clear(field('Fotos por envío'))
    await user.type(field('Fotos por envío'), '90')
    expect(screen.getByText('Escribe un número entero entre 1 y 60.')).toBeTruthy()
    expect(field('Fotos por envío').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
    await user.click(screen.getByRole('button', { name: 'Descartar' }))
    expect(field('Fotos por envío').value).toBe('40')
  })

  it('guarda el tope de videos para estados (1 a 100)', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotImagesConfigCard />)
    await screen.findByRole('region', { name: 'Uso de hoy' })
    await user.clear(field('Videos por inmobiliaria al día'))
    await user.type(field('Videos por inmobiliaria al día'), '150')
    expect(screen.getByText('Escribe un número entero entre 1 y 100.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
    await user.clear(field('Videos por inmobiliaria al día'))
    await user.type(field('Videos por inmobiliaria al día'), '25')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(puts.at(-1)).toMatchObject({ videoDaily: 25 }))
  })

  it('guarda los topes por su ruta y el aviso público por el PATCH de la inmobiliaria', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotImagesConfigCard />)
    await screen.findByRole('region', { name: 'Uso de hoy' })
    await user.clear(field('Por persona al día'))
    await user.type(field('Por persona al día'), '150')
    await user.clear(field('Por inmobiliaria al día'))
    await user.type(field('Por inmobiliaria al día'), '120')
    expect(screen.getByText(/rige el de la inmobiliaria/)).toBeTruthy()
    await user.click(
      screen.getByRole('switch', { name: 'Mostrar «Foto editada con IA» en la ficha pública' }),
    )
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() =>
      expect(puts.at(-1)).toEqual({
        enabled: true,
        memberDaily: 150,
        tenantDaily: 120,
        sendMax: 40,
        previewDays: 30,
        videoDaily: 10,
      }),
    )
    await waitFor(() =>
      expect(patches.at(-1)).toEqual({ publicSettings: { ai_edited_notice: true } }),
    )
  })
})
