import type { MetaDiscoveredNumber } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { MetaConnectDialog } from '../../../../src/features/channels/whatsapp/meta-connect-dialog'
import {
  META_ID,
  NUMBER_ID,
  number,
  overview,
  routeStatus,
  twoRoutes,
} from '../../../support/whatsapp-numbers'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

const TOKEN = 'EAAG-token-de-prueba-largo-123456'

const found = (over: Partial<MetaDiscoveredNumber>): MetaDiscoveredNumber => ({
  wabaId: '102030405060708',
  wabaName: 'Andina S.A.S.',
  phoneNumberId: '109876543210987',
  phoneE164: '+573001234567',
  verifiedName: 'Andina Ventas',
  qualityRating: 'GREEN',
  needsRegistration: false,
  availability: 'joins',
  numberId: NUMBER_ID,
  activeProvider: 'evolution',
  ...over,
})

const DISCOVERY = {
  discovery: true,
  numbers: [
    found({}),
    found({
      phoneNumberId: '108765432109876',
      phoneE164: '+576045551234',
      availability: 'new',
      numberId: null,
      activeProvider: null,
      needsRegistration: true,
    }),
    found({
      phoneNumberId: '107654321098765',
      phoneE164: '+573001112233',
      availability: 'unavailable',
      numberId: null,
      activeProvider: null,
    }),
  ],
}

function open(ov = overview()) {
  renderWithSession(
    <MetaConnectDialog open overview={ov} numbers={[number()]} onClose={() => {}} />,
  )
}

describe('Conectar con la API de Meta ("pega el token")', () => {
  it('descubre los números, explica la unión y conecta con makeActive', async () => {
    const { calls } = stubApi({
      'POST /v1/whatsapp/meta/discover': () => ({ body: DISCOVERY }),
      'POST /v1/whatsapp/meta/connect': () => ({
        body: { number: twoRoutes(), route: routeStatus({ id: META_ID, status: 'connected' }) },
      }),
    })
    open()
    await userEvent.type(screen.getByLabelText('Token de acceso permanente'), TOKEN)
    await userEvent.click(screen.getByRole('button', { name: /Buscar mis números/ }))
    expect(await screen.findByText(/se suma a esa misma bandeja/)).toBeTruthy()
    expect(calls[0]?.body).toEqual({ accessToken: TOKEN })
    // El de otra cuenta no se puede elegir; el mensaje es genérico.
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios[2]?.disabled).toBe(true)
    expect(screen.getByText('Este número ya está conectado en otra cuenta.')).toBeTruthy()
    await userEvent.click(screen.getByLabelText('Enviar por la API de Meta desde ya'))
    await userEvent.click(screen.getByRole('button', { name: /Conectar este número/ }))
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/v1/whatsapp/meta/connect')?.body).toEqual({
        accessToken: TOKEN,
        wabaId: '102030405060708',
        phoneNumberId: '109876543210987',
        makeActive: true,
      }),
    )
    expect(await screen.findByText('Conectado por la API de Meta')).toBeTruthy()
    expect(screen.getByText('¿Qué vía usar para enviar?')).toBeTruthy()
  })

  it('número sin registrar: pide el PIN de 6 dígitos antes de conectar', async () => {
    const { calls } = stubApi({ 'POST /v1/whatsapp/meta/discover': () => ({ body: DISCOVERY }) })
    open()
    await userEvent.type(screen.getByLabelText('Token de acceso permanente'), TOKEN)
    await userEvent.click(screen.getByRole('button', { name: /Buscar mis números/ }))
    await userEvent.click((await screen.findAllByRole('radio'))[1] as HTMLElement)
    expect(screen.getByLabelText('PIN de verificación en dos pasos')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Conectar este número/ }))
    expect(await screen.findByText('El PIN tiene 6 dígitos')).toBeTruthy()
    expect(calls.some((c) => c.path === '/v1/whatsapp/meta/connect')).toBe(false)
  })

  it('sin descubrimiento en el servidor: pide WABA y phone_number_id y valida con el contrato', async () => {
    const { calls } = stubApi({})
    open(overview({ meta: { discovery: false, embeddedSignup: null } }))
    expect(screen.getByLabelText('ID de la cuenta de WhatsApp Business')).toBeTruthy()
    await userEvent.type(screen.getByLabelText('Token de acceso permanente'), TOKEN)
    await userEvent.type(screen.getByLabelText('Phone number ID'), 'abc')
    await userEvent.click(screen.getByRole('button', { name: /^Conectar$/ }))
    expect((await screen.findAllByText('Identificador de Meta inválido')).length).toBe(2)
    expect(calls).toHaveLength(0)
  })

  it('"Conectar con Facebook" solo si el servidor lo informa disponible', async () => {
    stubApi({})
    open()
    expect(screen.queryByRole('button', { name: /Conectar con Facebook/ })).toBeNull()
  })

  it('con Embedded Signup configurado aparece el botón', async () => {
    stubApi({})
    open(overview({ meta: { discovery: true, embeddedSignup: { appId: '1', configId: '2' } } }))
    expect(screen.getByRole('button', { name: /Conectar con Facebook/ })).toBeTruthy()
  })
})
