import type { MfaPolicy, SecurityOverview, Tenant } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { getMockTenant } from '@/mocks/handlers/settings'
import SecurityTab from '../../../../src/features/account/tabs/security-tab'
import {
  effectivePolicy,
  TenantMfaPolicySection,
} from '../../../../src/features/settings/tabs/security-tenant-policy'
import TeamTab from '../../../../src/features/settings/tabs/team-tab'
import { renderWithSession, stubApi } from '../test-helpers'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn() }),
}))

const overview = (over: Partial<SecurityOverview> = {}): SecurityOverview => ({
  twoFactorEnabled: true,
  twoFactorRequired: false,
  mfaPlatformMinimum: 'none',
  notifyNewSignIn: true,
  emailVerified: true,
  passwordChangedAt: null,
  ...over,
})

function tenantWith(policy: MfaPolicy): Tenant {
  const t = getMockTenant()
  return { ...t, settings: { ...t.settings, mfa_required_for: policy } }
}

function stubTenant(policy: MfaPolicy) {
  let current = policy
  return stubApi({
    'GET /v1/tenant': () => ({ body: tenantWith(current) }),
    'PATCH /v1/tenant': (call) => {
      const next = (call.body as { settings: { mfa_required_for: MfaPolicy } }).settings
        .mfa_required_for
      current = next
      return { body: tenantWith(next) }
    },
  })
}

const radio = (name: RegExp) => screen.getByRole('radio', { name })

describe('Equipo y roles › Política de la inmobiliaria (2FA obligatoria)', () => {
  it('muestra la política guardada y la cambia con PATCH /v1/tenant', async () => {
    const { calls } = stubTenant('none')
    renderWithSession(<TenantMfaPolicySection overview={overview()} />)
    await screen.findByRole('radio', { name: /Opcional/ })
    expect((radio(/Opcional/) as HTMLInputElement).checked).toBe(true)
    await userEvent.click(radio(/Todo el equipo/))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        settings: { mfa_required_for: 'all' },
      }),
    )
    await waitFor(() => expect((radio(/Todo el equipo/) as HTMLInputElement).checked).toBe(true))
  })

  it('sin 2FA propia no deja exigirla (la API lo rechazaría) y lo explica', async () => {
    const { calls } = stubTenant('none')
    renderWithSession(<TenantMfaPolicySection overview={overview({ twoFactorEnabled: false })} />)
    await screen.findByText(/primero activa tu propia verificación/)
    expect((radio(/Administradores/) as HTMLInputElement).disabled).toBe(true)
    expect((radio(/Todo el equipo/) as HTMLInputElement).disabled).toBe(true)
    await userEvent.click(radio(/Administradores/))
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('con mínimo de plataforma "admins", "Opcional" no se puede elegir y se ve "Administradores"', async () => {
    stubTenant('none')
    renderWithSession(
      <TenantMfaPolicySection overview={overview({ mfaPlatformMinimum: 'admins' })} />,
    )
    await screen.findByText('La plataforma exige al menos administradores.')
    expect((radio(/Opcional/) as HTMLInputElement).disabled).toBe(true)
    expect((radio(/Administradores/) as HTMLInputElement).checked).toBe(true)
    expect(effectivePolicy('none', 'admins')).toBe('admins')
    expect(effectivePolicy('all', 'admins')).toBe('all')
  })

  it('paridad con la API: solo el administrador la ve, en Equipo y roles', async () => {
    stubApi({
      'GET /auth/security': () => ({ body: overview() }),
      'GET /v1/tenant': () => ({ body: tenantWith('none') }),
      'GET /v1/users': () => ({
        body: { items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 },
      }),
    })
    const agent = renderWithSession(<TeamTab canManage={false} />, { role: 'agent' })
    await screen.findByText('Miembros del equipo')
    expect(screen.queryByText('Política de la inmobiliaria')).toBeNull()
    agent.unmount()
    renderWithSession(<TeamTab canManage />, { role: 'admin' })
    expect(await screen.findByRole('radio', { name: /Todo el equipo/ })).toBeTruthy()
  })

  it('ya no está en Mi cuenta › Seguridad (afecta a todo el equipo)', async () => {
    stubApi({
      'GET /auth/security': () => ({ body: overview() }),
      'GET /auth/security/sessions': () => ({ body: { items: [] } }),
      'GET /auth/security/events': () => ({ body: { items: [] } }),
      'GET /v1/tenant': () => ({ body: tenantWith('none') }),
    })
    renderWithSession(<SecurityTab canManage />, { role: 'admin' })
    await screen.findByText('Verificación en dos pasos')
    expect(screen.queryByText('Política de la inmobiliaria')).toBeNull()
    expect(screen.queryByRole('radio', { name: /Todo el equipo/ })).toBeNull()
  })
})
