import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  QrConnectDialog,
  type QrTarget,
} from '../../../../src/features/channels/whatsapp/qr-connect-dialog'
import {
  EVO_ID,
  META_ID,
  NUMBER_ID,
  number,
  route,
  routeStatus,
} from '../../../support/whatsapp-numbers'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

const pending = number({
  phoneE164: null,
  state: 'pending',
  routes: [route({ status: 'connecting', connectedAt: null })],
})

function open(target: QrTarget, onClose: () => void = () => {}) {
  renderWithSession(
    <QrConnectDialog target={target} numbersLimit={2} pollMs={40} onClose={onClose} />,
  )
}

describe('Conectar por QR', () => {
  it('bandeja nueva: genera el QR, lo sondea y muestra el número detectado al escanear', async () => {
    let polls = 0
    const { calls } = stubApi({
      'POST /v1/whatsapp/numbers': () => ({
        status: 201,
        body: { number: pending, route: routeStatus() },
      }),
      'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': () => {
        polls += 1
        return {
          body:
            polls < 2
              ? routeStatus({ qrCode: 'data:image/svg+xml;utf8,%3Csvg%20id%3D%222%22%2F%3E' })
              : routeStatus({ status: 'connected', qrCode: null, phoneNumber: '+573005550199' }),
        }
      },
      'GET /v1/whatsapp/numbers/:id': () => ({ body: number({ phoneE164: '+573005550199' }) }),
    })
    open({ mode: 'new' })
    await userEvent.type(screen.getByLabelText('Nombre de la bandeja'), 'Arriendos')
    await userEvent.click(screen.getByRole('button', { name: /Generar código QR/ }))
    expect(await screen.findByAltText('Código QR para vincular WhatsApp')).toBeTruthy()
    expect(screen.getByText(/Dispositivos vinculados/)).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'Arriendos' })
    expect(await screen.findByText('¡WhatsApp conectado!', {}, { timeout: 3000 })).toBeTruthy()
    expect(screen.getByText('+57 300 555 0199')).toBeTruthy()
    expect(polls).toBeGreaterThanOrEqual(2)
  })

  it('conectado sin avisos que leer: «Conectado» un momento y la ventana se cierra sola', async () => {
    let polls = 0
    stubApi({
      'POST /v1/whatsapp/numbers': () => ({
        status: 201,
        body: { number: pending, route: routeStatus() },
      }),
      'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': () => {
        polls += 1
        return {
          body:
            polls < 2
              ? routeStatus({ qrCode: 'data:image/svg+xml;utf8,%3Csvg%2F%3E' })
              : routeStatus({ status: 'connected', qrCode: null, phoneNumber: '+573005550199' }),
        }
      },
      'GET /v1/whatsapp/numbers/:id': () => ({ body: number({ phoneE164: '+573005550199' }) }),
    })
    const onClose = vi.fn()
    open({ mode: 'new' }, onClose)
    await userEvent.type(screen.getByLabelText('Nombre de la bandeja'), 'Ventas')
    await userEvent.click(screen.getByRole('button', { name: /Generar código QR/ }))
    expect(await screen.findByText('¡WhatsApp conectado!', {}, { timeout: 3000 })).toBeTruthy()
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 3500 })
  })

  it('reconectar: genera el QR al abrir con POST …/:id/connect', async () => {
    const { calls } = stubApi({
      'POST /v1/whatsapp/numbers/:id/connect': () => ({
        body: { number: pending, route: routeStatus() },
      }),
      'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': () => ({ body: routeStatus() }),
    })
    open({ mode: 'existing', number: pending })
    expect(await screen.findByAltText('Código QR para vincular WhatsApp')).toBeTruthy()
    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0]?.path).toBe(`/v1/whatsapp/numbers/${NUMBER_ID}/connect`)
  })

  it('el mismo número ya estaba (unión): avisa que no se duplicó y pide elegir la vía', async () => {
    stubApi({
      'POST /v1/whatsapp/numbers/:id/connect': () => ({
        body: { number: pending, route: routeStatus() },
      }),
      'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': () => ({
        body: routeStatus({ status: 'connected', numberId: META_ID, phoneNumber: '+573001234567' }),
      }),
      'GET /v1/whatsapp/numbers/:id': () => ({
        body: number({ id: META_ID, name: 'Ventas', routeChoiceNeeded: true }),
      }),
    })
    open({ mode: 'existing', number: pending })
    expect(
      await screen.findByText('Este número ya estaba en tu cuenta', {}, { timeout: 3000 }),
    ).toBeTruthy()
    expect(screen.getByText(/No se duplicó nada/)).toBeTruthy()
    expect(screen.getByText('¿Qué vía usar para enviar?')).toBeTruthy()
  })

  it('otro número escaneado: muestra el motivo y permite generar otro código', async () => {
    let posts = 0
    stubApi({
      'POST /v1/whatsapp/numbers/:id/connect': () => {
        posts += 1
        return { body: { number: pending, route: routeStatus() } }
      },
      'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': () => ({
        body: routeStatus({
          status: 'error',
          qrCode: null,
          lastError: 'Escaneaste otro número: esta bandeja es del +57 300 123 4567',
        }),
      }),
    })
    open({ mode: 'existing', number: pending })
    expect(await screen.findByText(/Escaneaste otro número/, {}, { timeout: 3000 })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Generar otro código/ }))
    await waitFor(() => expect(posts).toBe(2))
  })

  it('límite del plan (402): mensaje claro y sin reintentar', async () => {
    stubApi({
      'POST /v1/whatsapp/numbers': () => ({
        status: 402,
        body: {
          success: false,
          error: {
            code: 'PLAN_LIMIT',
            message: 'límite',
            details: { resource: 'whatsappNumbers' },
          },
        },
      }),
    })
    open({ mode: 'new' })
    await userEvent.click(screen.getByRole('button', { name: /Generar código QR/ }))
    expect(await screen.findByText('Llegaste al máximo de números de tu cuenta')).toBeTruthy()
    expect(screen.getByText(/depende de tu plan/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Intentar de nuevo' })).toBeNull()
  })

  it('vincular con código: exige el celular y lo envía en E.164', async () => {
    const { calls } = stubApi({
      'POST /v1/whatsapp/numbers': () => ({
        status: 201,
        body: { number: pending, route: routeStatus({ qrCode: null, pairingCode: 'WZ7K-4QPA' }) },
      }),
      'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': () => ({
        body: routeStatus({ id: EVO_ID, qrCode: null, pairingCode: 'WZ7K-4QPA' }),
      }),
    })
    open({ mode: 'new' })
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: /Generar código/ }))
    expect(
      await screen.findByText('Escribe el celular del WhatsApp que vas a conectar'),
    ).toBeTruthy()
    expect(calls).toHaveLength(0)
    await userEvent.type(
      screen.getByLabelText('Celular del WhatsApp que vas a conectar'),
      '3001234567',
    )
    await userEvent.click(screen.getByRole('button', { name: /Generar código/ }))
    expect(await screen.findByText('WZ7K-4QPA')).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ pairingPhone: '+573001234567' })
  })
})
