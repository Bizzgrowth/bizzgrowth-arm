import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SecurityTab from '../../../../src/features/account/tabs/security-tab'
import { renderWithSession } from '../../settings/test-helpers'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}))

const NOW = '2026-11-07T15:00:00.000Z'
const device = (label: string, mobile = false) => ({
  browser: label.split(' ')[0] ?? label,
  os: 'Linux',
  mobile,
  label,
})

interface Call {
  method: string
  path: string
  body: unknown
}

/** fetch simulado: rutas propias con sobre `{ success, data }`; Better Auth en crudo. */
function stub(overrides: Record<string, () => Response> = {}) {
  const calls: Call[] = []
  let notify = true
  let sessions = [
    {
      id: '00000000-0000-4000-8000-000000000001',
      current: true,
      createdAt: NOW,
      lastActiveAt: NOW,
      expiresAt: NOW,
      ipAddress: '203.0.113.5',
      device: device('Chrome en Linux'),
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      current: false,
      createdAt: NOW,
      lastActiveAt: NOW,
      expiresAt: NOW,
      ipAddress: '198.51.100.9',
      device: device('Safari en iOS', true),
    },
  ]
  const ok = (data: unknown) => Response.json({ success: true, data })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost')
      const method = (init?.method ?? 'GET').toUpperCase()
      const path = url.pathname.replace(/^\/api/, '')
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
      calls.push({ method, path, body })
      const key = `${method} ${path}`
      if (overrides[key]) return overrides[key]()
      if (key === 'GET /auth/security' || key === 'PATCH /auth/security') {
        if (method === 'PATCH') notify = (body as { notifyNewSignIn: boolean }).notifyNewSignIn
        return ok({
          twoFactorEnabled: false,
          twoFactorRequired: false,
          mfaPlatformMinimum: 'none',
          notifyNewSignIn: notify,
          emailVerified: true,
          passwordChangedAt: NOW,
        })
      }
      if (key === 'GET /auth/security/sessions') return ok({ items: sessions })
      if (key === 'POST /auth/security/sessions/revoke-others') {
        const n = sessions.filter((s) => !s.current).length
        sessions = sessions.filter((s) => s.current)
        return ok({ revoked: n })
      }
      if (key === 'GET /auth/security/events') {
        return ok({
          items: [
            {
              id: 'e1',
              type: 'sign_in_failed',
              success: false,
              createdAt: NOW,
              ipAddress: '198.51.100.9',
              device: device('Safari en iOS', true),
            },
            {
              id: 'e2',
              type: 'sign_in',
              success: true,
              createdAt: NOW,
              ipAddress: '203.0.113.5',
              device: device('Chrome en Linux'),
            },
          ],
        })
      }
      return Response.json({ code: 'NOT_FOUND', message: key }, { status: 404 })
    }),
  )
  return calls
}

describe('Mi cuenta › Seguridad', () => {
  it('sesiones activas: marca la actual, no expone tokens y cierra las demás', async () => {
    const calls = stub()
    renderWithSession(<SecurityTab canManage />)
    expect(await screen.findByText('Safari en iOS')).toBeTruthy()
    expect(screen.getByText('Esta sesión')).toBeTruthy()
    expect(screen.getAllByText(/IP 198\.51\.100\.9/).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: /Cerrar las demás/ }))
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/auth/security/sessions/revoke-others')).toBe(true),
    )
    await waitFor(() => expect(screen.queryByText('Safari en iOS', { selector: 'p' })).toBeNull())
  })

  it('actividad reciente legible y avisos de nuevo dispositivo', async () => {
    const calls = stub()
    renderWithSession(<SecurityTab canManage />)
    expect(await screen.findByText('Intento de inicio de sesión fallido')).toBeTruthy()
    expect(screen.getByText('Fallido')).toBeTruthy()
    const toggle = await screen.findByRole('switch')
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    await userEvent.click(toggle)
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ notifyNewSignIn: false }),
    )
  })

  it('activar 2FA: pide la contraseña, muestra el QR y la clave manual', async () => {
    stub({
      'POST /auth/two-factor/enable': () =>
        Response.json({
          totpURI:
            'otpauth://totp/Bizzgrowth%20ARM:ana%40sol.co?secret=JBSWY3DPEHPK3PXP&issuer=Bizzgrowth%20ARM&digits=6&period=30',
          backupCodes: ['abcde-12345', 'fghij-67890'],
        }),
    })
    renderWithSession(<SecurityTab canManage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Activar' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Contraseña actual'), 'Mi clave actual 123')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }))
    const qr = await screen.findByAltText('Código QR para la app de autenticación')
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeTruthy()
    expect(screen.getByLabelText('Código de 6 dígitos')).toBeTruthy()
  })

  it('cambio de contraseña: medidor con la política y error de la contraseña actual', async () => {
    stub({
      'POST /auth/change-password': () =>
        Response.json({ code: 'INVALID_PASSWORD', message: 'Invalid password' }, { status: 400 }),
    })
    renderWithSession(<SecurityTab canManage />)
    await userEvent.type(await screen.findByLabelText('Contraseña actual'), 'Clave vieja 123')
    await userEvent.type(screen.getByLabelText('Nueva contraseña'), 'corta')
    expect(screen.getByText(/Faltan 7 caracteres/)).toBeTruthy()
    await userEvent.clear(screen.getByLabelText('Nueva contraseña'))
    await userEvent.type(screen.getByLabelText('Nueva contraseña'), 'Faro verde en la montaña')
    await userEvent.type(
      screen.getByLabelText('Confirmar nueva contraseña'),
      'Faro verde en la montaña',
    )
    await userEvent.click(screen.getByRole('button', { name: /Cambiar contraseña/ }))
    expect(await screen.findByText('La contraseña actual no es correcta')).toBeTruthy()
  })
})
