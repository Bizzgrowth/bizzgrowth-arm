import { describe, expect, it } from 'vitest'
import { authSessionSchema, registerTenantSchema } from '../src/auth'

describe('contratos de auth', () => {
  it('valida y normaliza el registro de inmobiliaria', () => {
    const parsed = registerTenantSchema.parse({
      tenantName: '  Inmobiliaria Sol ',
      fullName: 'Ana Gómez',
      email: 'ANA@Sol.co ',
      password: 'Faro verde en la montaña',
    })
    expect(parsed.tenantName).toBe('Inmobiliaria Sol')
    expect(parsed.email).toBe('ana@sol.co')
  })

  it('rechaza contraseñas débiles y teléfonos inválidos', () => {
    const res = registerTenantSchema.safeParse({
      tenantName: 'Sol',
      fullName: 'Ana',
      email: 'ana@sol.co',
      phone: 'abc',
      password: 'debil',
    })
    expect(res.success).toBe(false)
    if (!res.success) {
      const paths = res.error.issues.map((i) => i.path[0])
      expect(paths).toContain('password')
      expect(paths).toContain('phone')
    }
  })

  it('valida la sesión y convierte la expiración a fecha', () => {
    const s = authSessionSchema.parse({
      user: { id: 'u1', email: 'a@b.co', name: 'A', role: 'agent' },
      session: { id: 's1', expiresAt: '2030-01-01T00:00:00.000Z' },
      tenant: { id: 't1', name: 'Sol', slug: 'sol' },
    })
    expect(s.session.expiresAt).toBeInstanceOf(Date)
    expect(authSessionSchema.safeParse({ ...s, user: { ...s.user, role: 'root' } }).success).toBe(
      false,
    )
  })
})
