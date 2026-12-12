import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ResetPasswordForm } from '../../../../src/features/auth/components/reset-password-form'
import { renderWithRouter } from '../../../support/utils'

/*
 * Activar una cuenta invitada exige aceptar términos y la autorización de datos (casilla
 * NO marcada); se envía `acceptLegal` para que la API guarde la evidencia. El restablecimiento
 * normal de contraseña no muestra la casilla.
 */

const mocks = vi.hoisted(() => ({ resetPassword: vi.fn() }))

vi.mock('../../../../src/features/auth/auth-client', () => ({
  authClient: { resetPassword: mocks.resetPassword },
  authErrorMessage: (e: { message?: string; code?: string }) => e.message ?? e.code ?? 'error',
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const STRONG = 'Faro verde en la montaña'

async function fillPasswords() {
  await userEvent.type(screen.getByLabelText('Nueva contraseña'), STRONG)
  await userEvent.type(screen.getByLabelText('Confirmar contraseña'), STRONG)
}

beforeEach(() => {
  mocks.resetPassword.mockReset()
})

describe('ResetPasswordForm — invitación', () => {
  it('la casilla aparece sin marcar y sin ella no se activa la cuenta', async () => {
    await renderWithRouter(<ResetPasswordForm token="t" invite onInvalidToken={() => {}} />)
    const box = screen.getByRole('checkbox', { name: /Acepto los términos/ })
    expect(box.getAttribute('aria-checked')).toBe('false')
    expect(box.getAttribute('aria-required')).toBe('true')
    expect(screen.getByText(/autorizo al operador de la plataforma, como responsable/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Términos y condiciones' }).getAttribute('href')).toBe(
      '/terms',
    )
    await fillPasswords()
    await userEvent.click(screen.getByRole('button', { name: /Guardar contraseña/ }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(box.getAttribute('aria-invalid')).toBe('true')
    expect(mocks.resetPassword).not.toHaveBeenCalled()
  })

  it('con la casilla marcada envía acceptLegal', async () => {
    mocks.resetPassword.mockResolvedValue({ data: null, error: { code: 'INVALID_TOKEN' } })
    const onInvalid = vi.fn()
    await renderWithRouter(<ResetPasswordForm token="tok" invite onInvalidToken={onInvalid} />)
    await fillPasswords()
    await userEvent.click(screen.getByRole('checkbox', { name: /Acepto los términos/ }))
    await userEvent.click(screen.getByRole('button', { name: /Guardar contraseña/ }))
    await waitFor(() => expect(onInvalid).toHaveBeenCalledOnce())
    expect(mocks.resetPassword).toHaveBeenCalledWith({
      newPassword: STRONG,
      token: 'tok',
      fetchOptions: { body: { acceptLegal: true } },
    })
  })

  it('el restablecimiento normal no muestra la casilla', async () => {
    await renderWithRouter(<ResetPasswordForm token="t" onInvalidToken={() => {}} />)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
