import { publicSettingsSchema, type Tenant, tenantSettingsSchema } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { ReceptionWatchSection } from '../../../../src/features/channels/whatsapp/reception-watch'
import { WhatsappNumbersSection } from '../../../../src/features/channels/whatsapp/whatsapp-section'
import {
  EVO_ID,
  NUMBER_ID,
  number,
  overview,
  route,
  routeStatus,
} from '../../../support/whatsapp-numbers'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

/*
 * La línea por QR que envía pero no recibe: la tarjeta lo dice («Sin recepción desde…»)
 * a todos los roles; solo el admin ve «Volver a vincular QR» (cierra la sesión y abre el QR
 * nuevo). La vigilancia (encendido, umbral y espera) la edita el admin; el resto la ve sin poder
 * cambiarla.
 */

const LOST = '2026-11-29T05:00:00.000Z'
const lostNumber = () => number({ routes: [route({ receptionLostSince: LOST })] })

function setupCard(role: 'admin' | 'agent') {
  const api = stubApi({
    'GET /v1/whatsapp/overview': () => ({ body: overview() }),
    'GET /v1/whatsapp/numbers': (c) => ({
      body: { items: c.query.archived === 'true' ? [] : [lostNumber()] },
    }),
    'POST /v1/whatsapp/numbers/:id/routes/:routeId/unlink': () => ({
      body: routeStatus({ status: 'disconnected', qrCode: null }),
    }),
    'POST /v1/whatsapp/numbers/:id/connect': () => ({
      body: { number: lostNumber(), route: routeStatus() },
    }),
    'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': () => ({ body: routeStatus() }),
  })
  renderWithSession(<WhatsappNumbersSection canManage={role === 'admin'} />, { role })
  return api
}

const NOW = '2026-11-29T15:00:00.000Z'
const tenant = (reception = {}): Tenant => ({
  id: '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c00',
  name: 'Inmobiliaria Sol',
  slug: 'sol',
  logoUrl: null,
  logoSourceUrl: null,
  logoCrop: null,
  plan: 'esencial',
  botPrompt: null,
  settings: tenantSettingsSchema.parse({ whatsapp_reception: reception }),
  publicSettings: publicSettingsSchema.parse({}),
  publicCatalogUrl: 'https://app.test/p/sol',
  createdAt: NOW,
  updatedAt: NOW,
})

describe('Tarjeta del número: «Sin recepción»', () => {
  it('admin: estado, explicación y «Volver a vincular QR» cierra la sesión y abre el QR', async () => {
    const { calls } = setupCard('admin')
    expect(await screen.findByText(/^Sin recepción desde /)).toBeTruthy()
    // La vía y el número (su única vía conectada no recibe): ninguno dice «Conectada»/«Atendiendo».
    expect(screen.getAllByText('Sin recepción')).toHaveLength(2)
    expect(screen.queryByText('Conectada')).toBeNull()
    expect(screen.queryByText('Atendiendo')).toBeNull()
    expect(screen.getByText(/reiniciarla no lo arregló/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Volver a vincular QR' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Dispositivos vinculados/)).toBeTruthy()
    expect(within(dialog).getByText(/se conservan/)).toBeTruthy()
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cerrar sesión y mostrar QR' }),
    )
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.path.endsWith(`/routes/${EVO_ID}/unlink`)),
      ).toBe(true),
    )
    expect(await screen.findByAltText('Código QR para vincular WhatsApp')).toBeTruthy()
    expect(
      calls.some(
        (c) => c.method === 'POST' && c.path === `/v1/whatsapp/numbers/${NUMBER_ID}/connect`,
      ),
    ).toBe(true)
  })

  it('asesor: ve el estado y a quién le toca, sin el botón ni los menús', async () => {
    setupCard('agent')
    expect(await screen.findByText(/^Sin recepción desde /)).toBeTruthy()
    expect(screen.getByText(/Un administrador debe volver a vincular el código QR/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Volver a vincular QR' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Más acciones/ })).toBeNull()
  })

  it('una línea que recibe normal no muestra nada de esto', async () => {
    stubApi({
      'GET /v1/whatsapp/overview': () => ({ body: overview() }),
      'GET /v1/whatsapp/numbers': () => ({ body: { items: [number()] } }),
    })
    renderWithSession(<WhatsappNumbersSection canManage />, { role: 'admin' })
    expect(await screen.findByText('Conectada')).toBeTruthy()
    expect(screen.queryByText(/Sin recepción/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Volver a vincular QR' })).toBeNull()
  })
})

describe('Vigilancia de recepción (configuración)', () => {
  it('admin: valores por defecto y guarda el cambio en settings.whatsapp_reception', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant() }),
      'PATCH /v1/tenant': () => ({ body: tenant({ enabled: false }) }),
    })
    renderWithSession(<ReceptionWatchSection canManage />)
    const toggle = await screen.findByRole('switch', { name: /Vigilar que las líneas por QR/ })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('10 min')).toBeTruthy()
    expect(screen.getByText('5 min')).toBeTruthy()
    await userEvent.click(toggle)
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      settings: {
        whatsapp_reception: { enabled: false, threshold_minutes: 10, restart_wait_minutes: 5 },
      },
    })
  })

  it('sin permiso de administrar: solo lectura y controles deshabilitados', async () => {
    stubApi({ 'GET /v1/tenant': () => ({ body: tenant({ threshold_minutes: 20 }) }) })
    renderWithSession(<ReceptionWatchSection canManage={false} />, { role: 'agent' })
    const toggle = await screen.findByRole('switch', { name: /Vigilar que las líneas por QR/ })
    expect((toggle as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Solo lectura')).toBeTruthy()
    expect(screen.getByText('20 min')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Guardar/ })).toBeNull()
  })
})
