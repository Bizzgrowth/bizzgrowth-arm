import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginForm } from '../../../../src/features/auth/components/login-form'
import { PasswordStrength } from '../../../../src/features/auth/components/password-strength'
import { ResetPasswordForm } from '../../../../src/features/auth/components/reset-password-form'
import { renderWithRouter } from '../../../support/utils'

const mocks = vi.hoisted(() => ({
  signInEmail: vi.fn(),
  resetPassword: vi.fn(),
  authPost: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('../../../../src/features/auth/auth-client', () => ({
  authClient: {
    signIn: { email: mocks.signInEmail },
    resetPassword: mocks.resetPassword,
  },
  authPost: mocks.authPost,
  authErrorMessage: (e: { message?: string; code?: string }) => e.message ?? e.code ?? 'error',
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: mocks.toastError, success: mocks.toastSuccess }),
}))

const STRONG = 'Faro verde en la montaña'

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset()
})

describe('LoginForm — validación y seguridad', () => {
  it('muestra errores en línea y no llama a la API con campos vacíos', async () => {
    await renderWithRouter(<LoginForm />)
    await userEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    expect(await screen.findByText('El correo es obligatorio')).toBeTruthy()
    expect(screen.getByText('La contraseña es obligatoria')).toBeTruthy()
    expect(mocks.signInEmail).not.toHaveBeenCalled()
    // Accesibilidad: el control queda marcado como inválido y enlazado a su error.
    const email = screen.getByLabelText('Correo electrónico')
    expect(email.getAttribute('aria-invalid')).toBe('true')
    expect(email.getAttribute('aria-describedby')).toBeTruthy()
  })

  it('autocompletar del navegador: usuario y contraseña actual', async () => {
    await renderWithRouter(<LoginForm />)
    expect(screen.getByLabelText('Correo electrónico').getAttribute('autocomplete')).toBe(
      'username',
    )
    expect(screen.getByLabelText('Contraseña').getAttribute('autocomplete')).toBe(
      'current-password',
    )
  })

  it('valida el formato del correo', async () => {
    await renderWithRouter(<LoginForm />)
    await userEvent.type(screen.getByLabelText('Correo electrónico'), 'no-es-correo')
    await userEvent.type(screen.getByLabelText('Contraseña'), 'Algo1234')
    await userEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    expect(await screen.findByText('Correo electrónico inválido')).toBeTruthy()
    expect(mocks.signInEmail).not.toHaveBeenCalled()
  })

  it('normaliza el correo, envía y muestra el error genérico (sin revelar si existe)', async () => {
    mocks.signInEmail.mockResolvedValue({
      data: null,
      error: {
        status: 401,
        code: 'INVALID_EMAIL_OR_PASSWORD',
        message: 'Correo o contraseña incorrectos',
      },
    })
    await renderWithRouter(<LoginForm />)
    await userEvent.type(screen.getByLabelText('Correo electrónico'), '  Ana@Sol.CO ')
    await userEvent.type(screen.getByLabelText('Contraseña'), 'Secreta123')
    await userEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    await waitFor(() => expect(mocks.signInEmail).toHaveBeenCalledOnce())
    expect(mocks.signInEmail).toHaveBeenCalledWith({
      email: 'ana@sol.co',
      password: 'Secreta123',
      rememberMe: true,
    })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Correo o contraseña incorrectos')
    // La contraseña se borra tras el fallo.
    expect((screen.getByLabelText('Contraseña') as HTMLInputElement).value).toBe('')
  })

  it('bloqueo por intentos: muestra la espera y cómo desbloquear', async () => {
    mocks.signInEmail.mockResolvedValue({
      data: null,
      error: {
        status: 429,
        code: 'TOO_MANY_ATTEMPTS',
        message: 'Demasiados intentos fallidos. Por seguridad, espera 2 minutos',
      },
    })
    await renderWithRouter(<LoginForm />)
    await userEvent.type(screen.getByLabelText('Correo electrónico'), 'ana@sol.co')
    await userEvent.type(screen.getByLabelText('Contraseña'), 'Secreta123')
    await userEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('espera 2 minutos')
    expect(screen.getByRole('link', { name: 'Restablécela' })).toBeTruthy()
  })

  it('avisa si Bloq Mayús está activado', async () => {
    await renderWithRouter(<LoginForm />)
    const pw = screen.getByLabelText('Contraseña')
    // happy-dom no simula Bloq Mayús: el evento nativo responde como un navegador real.
    const ev = new KeyboardEvent('keydown', { key: 'A', bubbles: true })
    Object.defineProperty(ev, 'getModifierState', { value: (k: string) => k === 'CapsLock' })
    fireEvent(pw, ev)
    expect(await screen.findByText('Bloq Mayús está activado')).toBeTruthy()
    fireEvent.blur(pw)
    await waitFor(() => expect(screen.queryByText('Bloq Mayús está activado')).toBeNull())
  })

  it('cuenta con 2FA: pide el código de la app y lo verifica', async () => {
    mocks.signInEmail.mockResolvedValue({ data: { twoFactorRedirect: true }, error: null })
    mocks.authPost.mockResolvedValue({
      data: null,
      error: { status: 401, code: 'INVALID_CODE', message: 'Código incorrecto' },
    })
    await renderWithRouter(<LoginForm />)
    await userEvent.type(screen.getByLabelText('Correo electrónico'), 'ana@sol.co')
    await userEvent.type(screen.getByLabelText('Contraseña'), 'Secreta123')
    await userEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    const code = await screen.findByLabelText('Código de verificación')
    expect(code.getAttribute('autocomplete')).toBe('one-time-code')
    await userEvent.type(code, '12ab3456')
    expect((code as HTMLInputElement).value).toBe('123456')
    await userEvent.click(screen.getByRole('button', { name: 'Verificar y entrar' }))
    await waitFor(() =>
      expect(mocks.authPost).toHaveBeenCalledWith('/two-factor/verify-totp', {
        code: '123456',
        trustDevice: false,
      }),
    )
    expect((await screen.findByRole('alert')).textContent).toContain('Código incorrecto')
    // Alternativa: código de recuperación.
    await userEvent.click(screen.getByRole('button', { name: 'Usar un código de recuperación' }))
    expect(screen.getByLabelText('Código de recuperación')).toBeTruthy()
  })
})

describe('PasswordStrength', () => {
  it('guía por longitud y detecta datos personales', async () => {
    const { rerender } = await renderWithRouter(<PasswordStrength password="corta" />)
    expect(screen.getByText(/Faltan 7 caracteres/)).toBeTruthy()
    rerender(
      <PasswordStrength
        password="AnaGomez2026!"
        context={{ name: 'Ana Gómez', email: 'ana@sol.co' }}
      />,
    )
    expect(screen.getByText(/No uses tu correo, tu nombre/)).toBeTruthy()
    rerender(<PasswordStrength password={STRONG} />)
    expect(screen.getByText('Excelente')).toBeTruthy()
  })
})

describe('ResetPasswordForm — validación', () => {
  it('no envía si las contraseñas no coinciden', async () => {
    await renderWithRouter(<ResetPasswordForm token="t" onInvalidToken={() => {}} />)
    await userEvent.type(screen.getByLabelText('Nueva contraseña'), STRONG)
    await userEvent.type(screen.getByLabelText('Confirmar contraseña'), `${STRONG}!`)
    await userEvent.click(screen.getByRole('button', { name: /Guardar contraseña/ }))
    expect(await screen.findByText('Las contraseñas no coinciden')).toBeTruthy()
    expect(mocks.resetPassword).not.toHaveBeenCalled()
  })

  it('token inválido → avisa al padre', async () => {
    mocks.resetPassword.mockResolvedValue({
      data: null,
      error: { status: 400, code: 'INVALID_TOKEN' },
    })
    const onInvalid = vi.fn()
    await renderWithRouter(<ResetPasswordForm token="viejo" onInvalidToken={onInvalid} />)
    await userEvent.type(screen.getByLabelText('Nueva contraseña'), STRONG)
    await userEvent.type(screen.getByLabelText('Confirmar contraseña'), STRONG)
    await userEvent.click(screen.getByRole('button', { name: /Guardar contraseña/ }))
    await waitFor(() => expect(onInvalid).toHaveBeenCalledOnce())
    expect(mocks.resetPassword).toHaveBeenCalledWith({ newPassword: STRONG, token: 'viejo' })
  })

  it('contraseña filtrada según la API → error en el campo', async () => {
    mocks.resetPassword.mockResolvedValue({
      data: null,
      error: { status: 400, code: 'PASSWORD_COMPROMISED', message: 'Muy común' },
    })
    await renderWithRouter(<ResetPasswordForm token="t" onInvalidToken={() => {}} />)
    await userEvent.type(screen.getByLabelText('Nueva contraseña'), STRONG)
    await userEvent.type(screen.getByLabelText('Confirmar contraseña'), STRONG)
    await userEvent.click(screen.getByRole('button', { name: /Guardar contraseña/ }))
    expect(await screen.findByText('Muy común')).toBeTruthy()
  })
})
