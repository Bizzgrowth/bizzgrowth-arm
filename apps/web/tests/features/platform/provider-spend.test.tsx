import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AiPage } from '@/features/platform/ai/ai-page'
import { formatCop, spendText } from '@/features/platform/ai/format'
import { platformHandlers } from '@/mocks/handlers/platform'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { renderWithRouter } from '../../support/utils'

/* Gasto de los proveedores sin API de saldo: nunca «0,00» cuando faltan precios. */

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

const t = (o: Partial<Parameters<typeof spendText>[0]>) => ({
  costUsd: 0,
  unpricedTokens: 0,
  tokensIn: 0,
  tokensOut: 0,
  ...o,
})

describe('spendText / formatCop', () => {
  it('sin consumo no inventa un gasto', () => {
    expect(spendText(t({}), null).note).toBe('sin consumo')
  })
  it('tokens sin precio y costo 0 = «sin precio registrado», no 0,00', () => {
    const r = spendText(t({ tokensIn: 100, unpricedTokens: 100 }), 4000)
    expect(r.main).toBe('sin precio registrado')
  })
  it('costo parcial avisa que faltan precios', () => {
    const r = spendText(t({ costUsd: 1.5, tokensIn: 10, unpricedTokens: 5 }), null)
    expect(r.main).toContain('1,50')
    expect(r.note).toContain('faltan precios')
  })
  it('COP solo con tasa', () => {
    expect(formatCop(2, null)).toBeNull()
    expect(formatCop(2, 4000)).toMatch(/8\.000/)
    expect(spendText(t({ costUsd: 2, tokensIn: 1 }), 4000).note).toMatch(/≈.*8\.000/)
  })
})

describe('tarjeta de proveedor sin saldo por API', () => {
  it('muestra hoy / mes / desde que se conectó, el enlace de facturación y deja poner la tasa', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<AiPage />)
    const card = await screen.findByLabelText('OpenAI')
    const box = await within(card).findByLabelText('Gasto de OpenAI')
    expect(within(box).getByText('Gastado hoy')).toBeTruthy()
    expect(within(box).getByText('Gastado este mes')).toBeTruthy()
    expect(within(box).getByText('Desde que se conectó')).toBeTruthy()
    const link = within(box).getByRole('link', { name: /OpenAI \(Billing\)/ })
    expect(link.getAttribute('href')).toContain('platform.openai.com')
    await user.click(within(box).getByRole('button', { name: 'Poner tasa COP' }))
    await user.type(await screen.findByLabelText('Pesos por dólar'), '4100')
    await user.click(screen.getByRole('button', { name: 'Guardar tasa' }))
    await waitFor(() => expect(within(box).getByRole('button', { name: 'Tasa COP' })).toBeTruthy())
  })
})
