import type { AuthPublicConfig } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PartnerForm } from '@/features/portal/partner-form'
import { ApiError } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient } from '../../support/utils'

/*
 * «Publica con nosotros» con el reto anti-bots. El reto se resuelve ANTES de poder enviar
 * (botón deshabilitado hasta tener token), el token viaja con la solicitud, tras un envío fallido
 * se pide un reto nuevo (un token sirve una vez) y, si el servidor lo exige pero no lo tiene
 * configurado, el formulario se muestra como no disponible.
 */
const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  reply: null as null | (() => Promise<unknown>),
}))
vi.mock('@/features/portal/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/portal/api')>()),
  sendPartnerRequest: (input: unknown) => {
    mocks.send(input)
    return mocks.reply ? mocks.reply() : Promise.resolve({ received: true })
  },
}))
// El widget real carga el script del proveedor: aquí un doble que entrega un token al pulsarlo.
vi.mock('@/features/portal/captcha-widget', () => ({
  CaptchaWidget: (props: {
    siteKey: string
    action?: string
    resetKey?: number
    onToken: (token: string | null) => void
  }) => (
    <button
      type="button"
      data-testid="reto"
      data-site-key={props.siteKey}
      data-action={props.action}
      data-round={props.resetKey}
      onClick={() => props.onToken(`token-${props.resetKey}`)}
    >
      Resolver reto
    </button>
  ),
}))

const BASE: AuthPublicConfig = {
  captcha: null,
  captchaRequired: false,
  emailVerificationRequired: false,
  passwordMinLength: 12,
  passwordMaxLength: 128,
}
const WITH_CAPTCHA: AuthPublicConfig = {
  ...BASE,
  captcha: { provider: 'turnstile', siteKey: 'clave-del-sitio' },
  captchaRequired: true,
}

beforeEach(() => {
  mocks.send.mockReset()
  mocks.reply = null
})

function renderForm(config: AuthPublicConfig) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.authConfig, config)
  render(
    <QueryClientProvider client={queryClient}>
      <PartnerForm />
    </QueryClientProvider>,
  )
}

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Inmobiliaria'), 'Inmobiliaria Andina')
  await user.type(screen.getByLabelText('Ciudades donde operan'), 'Medellín')
  await user.type(screen.getByLabelText('Tu nombre'), 'Laura Gómez')
  await user.type(screen.getByLabelText('Correo'), 'laura@andina.test')
  await user.type(screen.getByLabelText('Celular o WhatsApp'), '300 555 0199')
  await user.click(screen.getByRole('combobox', { name: /Inmuebles que manejan/ }))
  await user.click(await screen.findByRole('option', { name: 'Entre 21 y 100' }))
  await user.click(screen.getByRole('checkbox', { name: /Autorizo el tratamiento/ }))
}

const submitButton = () =>
  screen.getByRole('button', { name: 'Enviar solicitud' }) as HTMLButtonElement

describe('solicitud de inmobiliarias con reto anti-bots', () => {
  it('sin reto (desarrollo): se envía sin token', async () => {
    const user = userEvent.setup()
    renderForm(BASE)
    expect(screen.queryByTestId('reto')).toBeNull()
    await fill(user)
    expect(submitButton().disabled).toBe(false)
    await user.click(submitButton())
    expect(await screen.findByRole('status')).toBeTruthy()
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.send.mock.calls[0]?.[0]).not.toHaveProperty('captchaToken')
  })

  it('con reto: no se puede enviar hasta resolverlo y el token viaja con la solicitud', async () => {
    const user = userEvent.setup()
    renderForm(WITH_CAPTCHA)
    await fill(user)
    const widget = screen.getByTestId('reto')
    expect(widget.dataset.siteKey).toBe('clave-del-sitio')
    // La acción ata el token a ESTE formulario (la API la compara).
    expect(widget.dataset.action).toBe('partner-request')
    expect(screen.getByText('Verificación de seguridad')).toBeTruthy()
    expect(submitButton().disabled).toBe(true)
    await user.click(submitButton())
    expect(mocks.send).not.toHaveBeenCalled()

    await user.click(widget)
    expect(submitButton().disabled).toBe(false)
    await user.click(submitButton())
    expect(await screen.findByRole('status')).toBeTruthy()
    expect(mocks.send.mock.calls[0]?.[0]).toMatchObject({
      captchaToken: 'token-0',
      consent: true,
      propertyRange: '21-100',
    })
  })

  it('si la API rechaza el reto: mensaje genérico, token descartado y reto nuevo', async () => {
    const user = userEvent.setup()
    mocks.reply = () => Promise.reject(new ApiError(400, 'CAPTCHA_FAILED', 'detalle interno'))
    renderForm(WITH_CAPTCHA)
    await fill(user)
    await user.click(screen.getByTestId('reto'))
    await user.click(submitButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      'No pudimos comprobar la verificación de seguridad. Inténtalo de nuevo.',
    )
    expect(alert.textContent).not.toContain('detalle interno')
    // El token ya se gastó: hay que resolver otro reto antes de reintentar.
    expect(screen.getByTestId('reto').dataset.round).toBe('1')
    expect(submitButton().disabled).toBe(true)
    mocks.reply = null
    await user.click(screen.getByTestId('reto'))
    await user.click(submitButton())
    expect(await screen.findByRole('status')).toBeTruthy()
    expect(mocks.send.mock.calls[1]?.[0]).toMatchObject({ captchaToken: 'token-1' })
  })

  it('reto obligatorio sin configurar en el servidor: formulario no disponible, nada se envía', async () => {
    const user = userEvent.setup()
    renderForm({ ...BASE, captchaRequired: true })
    await fill(user)
    expect(screen.getByText(/Por ahora no podemos recibir solicitudes/)).toBeTruthy()
    expect(screen.queryByTestId('reto')).toBeNull()
    expect(submitButton().disabled).toBe(true)
    await user.click(submitButton())
    expect(mocks.send).not.toHaveBeenCalled()
  })
})
