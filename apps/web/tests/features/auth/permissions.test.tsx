import { ROLE_PERMISSIONS } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { can, PERMISSIONS } from '../../../src/features/auth/permissions'
import { usePermissions } from '../../../src/features/auth/use-permissions'
import { createTestQueryClient, makeSession } from '../../support/utils'

describe('can()', () => {
  it('admin tiene todos los permisos', () => {
    for (const p of PERMISSIONS) expect(can('admin', p)).toBe(true)
  })

  it('agente edita datos de negocio pero no administra la cuenta', () => {
    expect(can('agent', 'properties:write')).toBe(true)
    expect(can('agent', 'leads:write')).toBe(true)
    expect(can('agent', 'appointments:write')).toBe(true)
    expect(can('agent', 'escalations:manage')).toBe(true)
    expect(can('agent', 'team:manage')).toBe(false)
    expect(can('agent', 'billing:manage')).toBe(false)
    expect(can('agent', 'whatsapp:manage')).toBe(false)
    expect(can('agent', 'monitor:view')).toBe(false)
  })

  it('solo lectura no tiene ningún permiso de escritura (salvo su chat IA personal)', () => {
    for (const p of PERMISSIONS) {
      if (can('read_only', p)) expect(p.endsWith(':read') || p === 'dashboard:chat', p).toBe(true)
    }
    expect(can('read_only', 'properties:write')).toBe(false)
    expect(can('read_only', 'settings:read')).toBe(false)
    expect(can('read_only', 'billing:read')).toBe(false)
  })

  it('usa la matriz única de contracts (la misma que la API)', () => {
    for (const role of ['admin', 'agent', 'read_only'] as const) {
      for (const p of PERMISSIONS) expect(can(role, p)).toBe(ROLE_PERMISSIONS[role].includes(p))
    }
  })

  it('sin rol no hay permisos', () => {
    expect(can(null, 'properties:write')).toBe(false)
    expect(can(undefined, 'monitor:view')).toBe(false)
  })
})

function hookWithRole(role: 'admin' | 'agent' | 'read_only' | null) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, role ? makeSession(role) : null)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return renderHook(() => usePermissions(), { wrapper }).result.current
}

describe('usePermissions()', () => {
  it('lee el rol de la sesión en caché (admin)', () => {
    const p = hookWithRole('admin')
    expect(p.role).toBe('admin')
    expect(p.isAdmin).toBe(true)
    expect(p.canWrite).toBe(true)
    expect(p.can('monitor:view')).toBe(true)
  })

  it('agente', () => {
    const p = hookWithRole('agent')
    expect(p.isAgent).toBe(true)
    expect(p.canWrite).toBe(true)
    expect(p.can('properties:write')).toBe(true)
    expect(p.can('settings:manage')).toBe(false)
  })

  it('solo lectura', () => {
    const p = hookWithRole('read_only')
    expect(p.isReadOnly).toBe(true)
    expect(p.canWrite).toBe(false)
    expect(p.can('leads:write')).toBe(false)
  })

  it('sin sesión', () => {
    const p = hookWithRole(null)
    expect(p.role).toBeNull()
    expect(p.canWrite).toBe(false)
    expect(p.can('properties:write')).toBe(false)
  })
})
