import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { WhatsappNumbersSection } from '../../../../src/features/channels/whatsapp/whatsapp-section'
import {
  EVO_ID,
  META_ID,
  NUMBER_ID,
  number,
  overview,
  route,
  routeStatus,
  twoRoutes,
} from '../../../support/whatsapp-numbers'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

type Role = 'admin' | 'agent'

function setup({
  items = [number()],
  archived = [],
  ov = overview(),
  role = 'admin',
}: {
  items?: ReturnType<typeof number>[]
  archived?: ReturnType<typeof number>[]
  ov?: ReturnType<typeof overview>
  role?: Role
} = {}) {
  const api = stubApi({
    'GET /v1/whatsapp/overview': () => ({ body: ov }),
    'GET /v1/whatsapp/numbers': (c) => ({
      body: { items: c.query.archived === 'true' ? archived : items },
    }),
    'POST /v1/whatsapp/numbers/:id/active-route': () => ({ body: number() }),
    'POST /v1/whatsapp/numbers/:id/routes/:routeId/unlink': () => ({
      body: routeStatus({ status: 'disconnected', qrCode: null }),
    }),
    'DELETE /v1/whatsapp/numbers/:id/routes/:routeId': () => ({
      body: { id: EVO_ID, outcome: 'deleted' },
    }),
    'DELETE /v1/whatsapp/numbers/:id': () => ({ body: { id: NUMBER_ID, outcome: 'archived' } }),
  })
  renderWithSession(<WhatsappNumbersSection canManage={role === 'admin'} />, { role })
  return api
}

describe('Canales › WhatsApp (bandejas)', () => {
  it('admin: lista la bandeja con su vía, el uso del límite y las vías para conectar', async () => {
    setup()
    expect(await screen.findByText('Ventas')).toBeTruthy()
    expect(screen.getByText('+57 300 123 4567')).toBeTruthy()
    expect(screen.getAllByText('1 de 2 números').length).toBeGreaterThan(0)
    expect(screen.getByRole('meter', { name: 'Números de WhatsApp en uso' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Conectar por QR/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Conectar con la API de Meta/ })).toBeTruthy()
    expect(screen.getByText('Código QR')).toBeTruthy()
    expect(screen.getByText('Conectada')).toBeTruthy()
  })

  it('mismo número por dos vías: "¿Qué vía usar para enviar?" llama a active-route', async () => {
    const { calls } = setup({ items: [twoRoutes()] })
    const banner = (await screen.findByText('¿Qué vía usar para enviar?')).closest('section')
    expect(banner).toBeTruthy()
    await userEvent.click(
      within(banner as HTMLElement).getByRole('button', { name: 'Usar API oficial de Meta' }),
    )
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/active-route'))?.body).toEqual({
        routeId: META_ID,
        disconnectOther: false,
      }),
    )
    expect(screen.getByText('En espera')).toBeTruthy()
  })

  it('límite alcanzado: mensaje claro "depende de tu plan" (sin precios) y QR deshabilitado', async () => {
    setup({ ov: overview({ numbersUsed: 2, numbersLimit: 2 }) })
    expect(await screen.findByText('Llegaste al máximo de números de tu cuenta')).toBeTruthy()
    expect(screen.getByText(/depende de tu plan/)).toBeTruthy()
    expect(screen.queryByText(/\$|COP|precio/i)).toBeNull()
    expect(
      (screen.getByRole('button', { name: /Conectar por QR/ }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('con una bandeja provisional vacía el QR sigue disponible aunque el límite esté lleno', async () => {
    const provisional = number({
      phoneE164: null,
      state: 'pending',
      routes: [route({ status: 'disconnected', connectedAt: null })],
    })
    setup({ items: [provisional], ov: overview({ numbersUsed: 1, numbersLimit: 1 }) })
    expect(await screen.findByText('Número sin vincular todavía')).toBeTruthy()
    expect(screen.queryByText('Llegaste al máximo de números de tu cuenta')).toBeNull()
    expect(
      (screen.getByRole('button', { name: /^Conectar por QR$/ }) as HTMLButtonElement).disabled,
    ).toBe(false)
  })

  it('Desvincular: explica que todo se conserva y llama a unlink (no borra)', async () => {
    const { calls } = setup()
    await userEvent.click(await screen.findByRole('button', { name: /Más acciones de la vía/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Desvincular' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/se conservan/)).toBeTruthy()
    expect(within(dialog).getByText(/volver a conectar el MISMO número/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Desvincular' }))
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.path.endsWith(`/routes/${EVO_ID}/unlink`)),
      ).toBe(true),
    )
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('Borrar vía: confirmación aparte y DELETE con { confirm: true }', async () => {
    const { calls } = setup()
    await userEvent.click(await screen.findByRole('button', { name: /Más acciones de la vía/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Borrar vía' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/NO se borran/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Borrar vía' }))
    await waitFor(() => {
      const del = calls.find((c) => c.method === 'DELETE')
      expect(del?.path).toBe(`/v1/whatsapp/numbers/${NUMBER_ID}/routes/${EVO_ID}`)
      expect(del?.body).toEqual({ confirm: true })
    })
  })

  it('Borrar bandeja: confirmación fuerte (hay que marcar) y explica que con historial se archiva', async () => {
    const { calls } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Más acciones de Ventas' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Borrar bandeja' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/se ARCHIVA/)).toBeTruthy()
    const confirm = within(dialog).getByRole('button', {
      name: 'Borrar bandeja',
    }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    await userEvent.click(within(dialog).getByRole('checkbox'))
    expect(confirm.disabled).toBe(false)
    await userEvent.click(confirm)
    await waitFor(() => {
      const del = calls.find((c) => c.method === 'DELETE')
      expect(del?.path).toBe(`/v1/whatsapp/numbers/${NUMBER_ID}`)
      expect(del?.body).toEqual({ confirm: true })
    })
  })

  it('"Requiere reconectar" (SEC-40) se ve con el botón para reconectar', async () => {
    setup({ items: [number({ routes: [route({ requiresReconnect: true })] })] })
    expect(await screen.findByText('Requiere reconectar.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reconectar' })).toBeTruthy()
  })

  it('archivadas aparte: se cargan al abrirlas', async () => {
    const { calls } = setup({
      archived: [
        number({ id: META_ID, name: 'Sede norte', archivedAt: '2026-11-10T10:00:00.000Z' }),
      ],
    })
    await screen.findByText('Ventas')
    await userEvent.click(screen.getByRole('button', { name: /Bandejas archivadas/ }))
    expect(await screen.findByText('Sede norte')).toBeTruthy()
    expect(screen.getByText(/se conservan/)).toBeTruthy()
    expect(
      calls.some((c) => c.path === '/v1/whatsapp/numbers' && c.query.archived === 'true'),
    ).toBe(true)
  })

  it('asesor: ve el estado sin acciones, sin menús ni elección de vía', async () => {
    setup({ items: [twoRoutes()], role: 'agent' })
    expect(await screen.findByText('Ventas')).toBeTruthy()
    expect(screen.getByText('Solo lectura')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Conectar por QR/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Más acciones/ })).toBeNull()
    expect(screen.queryByText('¿Qué vía usar para enviar?')).toBeNull()
    expect(screen.queryByRole('button', { name: /Reactivar/ })).toBeNull()
  })
})
