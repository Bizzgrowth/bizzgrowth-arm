import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AiPage } from '@/features/platform/ai/ai-page'
import { splitModels } from '@/features/platform/ai/model-options'
import { periodOf, shift } from '@/features/platform/ai/period'
import { platformHandlers } from '@/mocks/handlers/platform'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { renderWithRouter } from '../../support/utils'

/*
 * F2-B — consola › IA: tarjetas de los 4 proveedores (clave enmascarada, saldo en vivo,
 * modelos y consumo del elegido), conectar una clave validada por la API, cadena de respaldo,
 * gasto por período y avisos cuando la IA falla. Con los mocks de la consola (contratos reales).
 */

const server = setupServer(...platformAiHandlers, ...platformHandlers)
const ROOT = '0b7c9e1a-3d5f-4a2c-8e6b-9f1d3a5c7e90'

beforeAll(() => server.listen())
afterAll(() => server.close())
beforeEach(() => {
  localStorage.setItem(
    'inmo-mock-db-v2',
    JSON.stringify({ sessionUserId: ROOT, users: [{ id: ROOT, platformAdmin: true }] }),
  )
})

describe('consola › IA', () => {
  it('muestra los 4 proveedores con su clave enmascarada, saldo en vivo y consumo del modelo', async () => {
    await renderWithRouter(<AiPage />)
    const deepseek = await screen.findByLabelText('DeepSeek')
    expect(within(deepseek).getByText(/Clave ••••AB12/)).toBeTruthy()
    expect(await within(deepseek).findByText('US$ 18,42')).toBeTruthy()
    expect(await within(deepseek).findByText(/Consumo en noviembre|Consumo en/)).toBeTruthy()
    const openai = screen.getByLabelText('OpenAI')
    expect(await within(openai).findByText(/no entrega el saldo por API/)).toBeTruthy()
    const anthropic = screen.getByLabelText('Anthropic (Claude)')
    expect(within(anthropic).getByText('Sin clave')).toBeTruthy()
    expect(within(anthropic).getByRole('button', { name: 'Conectar y validar' })).toBeTruthy()
  })

  it('«Comprobar» llama de verdad al proveedor con la clave guardada y dice si responde', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<AiPage />)
    const deepseek = await screen.findByLabelText('DeepSeek')
    await user.click(within(deepseek).getByRole('button', { name: 'Comprobar' }))
    expect(await within(deepseek).findByText(/Responde · 0,4 s · \d+ modelos?/)).toBeTruthy()
  })

  it('conectar una clave: la rechazada muestra el motivo; la válida deja el proveedor conectado', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<AiPage />)
    const gemini = await screen.findByLabelText('Google Gemini')
    const input = within(gemini).getByPlaceholderText('Pega aquí la clave')
    await user.type(input, 'corta-123')
    await user.click(within(gemini).getByRole('button', { name: 'Conectar y validar' }))
    expect(await within(gemini).findByText(/rechazó la clave/)).toBeTruthy()
    await user.clear(input)
    await user.type(input, 'AIza-prueba-valida-9999')
    await user.click(within(gemini).getByRole('button', { name: 'Conectar y validar' }))
    await waitFor(() => expect(within(gemini).getByText('Conectado')).toBeTruthy())
    expect(within(gemini).getByText(/Clave ••••9999/)).toBeTruthy()
  })

  it('cadena de respaldo: principal y respaldo en orden, con la explicación', async () => {
    await renderWithRouter(<AiPage />)
    expect(await screen.findByText('Principal')).toBeTruthy()
    expect(screen.getByText('Respaldo 1')).toBeTruthy()
    expect(screen.getByText(/si falla .* responde el siguiente/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Guardar cadena' })).toBeTruthy()
  })

  it('modelos que el proveedor lista pero no responden: deshabilitados, con su motivo y aparte', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<AiPage />)
    const openai = await screen.findByLabelText('OpenAI')
    await user.click(await within(openai).findByRole('combobox', { name: 'Modelos disponibles' }))
    expect(await screen.findByText('No disponibles con esta clave')).toBeTruthy()
    expect(screen.getByText('OpenAI no lo acepta con esta clave: modelo sin acceso')).toBeTruthy()
    const blocked = screen.getByRole('option', { name: /gpt-6\.1-terra/ })
    expect(blocked.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('option', { name: /gpt-5-mini/ }).getAttribute('aria-disabled')).toBe(
      null,
    )
  })

  it('el recomendado de Google va primero y los no disponibles al final', () => {
    const m = (id: string, available?: boolean) => ({ id, label: id, price: null, available })
    const { usable, unavailable } = splitModels('gemini', [
      m('gemini-2.5-flash', false),
      m('gemini-3.1-flash-lite', true),
      m('gemini-3.5-flash-lite', true),
      m('gemini-x'),
    ])
    expect(usable.map((x) => x.id)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-x',
    ])
    expect(unavailable.map((x) => x.id)).toEqual(['gemini-2.5-flash'])
  })

  it('gasto: totales en USD y tokens, gráfica y desglose; cambia de período', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<AiPage />)
    expect(await screen.findByText('Costo estimado')).toBeTruthy()
    expect(screen.getByText('Por proveedor')).toBeTruthy()
    expect(screen.getByText('Por modelo')).toBeTruthy()
    expect(screen.getByText('Sin precio')).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: 'Año' }))
    expect(await screen.findByText(String(new Date().getFullYear()))).toBeTruthy()
  })

  it('avisos cuando la IA falla: destinos de la plataforma y minutos entre avisos', async () => {
    await renderWithRouter(<AiPage />)
    expect(await screen.findByText('Avisos cuando la IA falla')).toBeTruthy()
    expect(await screen.findByText('Soporte')).toBeTruthy()
    expect(screen.getByDisplayValue('15')).toBeTruthy()
    expect(screen.getByText(/Correo no configurado en el servidor/)).toBeTruthy()
  })
})

describe('períodos', () => {
  it('semana de lunes a domingo, mes y año; anterior y siguiente', () => {
    const d = new Date(2026, 10, 28, 12)
    expect(periodOf('week', d)).toMatchObject({ from: '2026-11-23', to: '2026-11-29' })
    expect(periodOf('month', d)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' })
    expect(shift(periodOf('month', d), -1)).toMatchObject({ from: '2026-10-01', to: '2026-10-31' })
    expect(shift({ preset: 'range', from: '2026-11-01', to: '2026-11-10' }, 1)).toMatchObject({
      from: '2026-11-11',
      to: '2026-11-20',
    })
  })
})
