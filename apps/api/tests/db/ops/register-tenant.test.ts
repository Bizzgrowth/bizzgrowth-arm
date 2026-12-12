import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { RegistrationError, registerTenantWithAdmin } from '../../../src/db/ops/register-tenant'
import { hashPassword, verifyPassword } from '../../../src/lib/password'
import { type Clients, connect } from '../../support/db/helpers'

let c: Clients
let passwordHash: string

beforeAll(async () => {
  c = connect()
  passwordHash = await hashPassword('Registro123!Dev')
})
afterAll(async () => {
  await c.admin`delete from public.tenants where slug like 'registro-%'`
  await c.admin`delete from auth."user" where email like '%@registro.test'`
  await c.close()
})

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'ok'
  } catch (err) {
    return err instanceof RegistrationError ? err.code : 'otro'
  }
}

describe('registerTenantWithAdmin', () => {
  it('crea tenant + usuario de auth + credencial + perfil admin + auditoría en una transacción', async () => {
    const r = await registerTenantWithAdmin(c.adminDb.db, {
      tenant: { name: 'Registro Uno', slug: 'registro-uno' },
      admin: { email: 'Admin@Registro.test', fullName: 'Ana Admin', passwordHash },
    })
    const [profile] =
      await c.admin`select tenant_id, email, role from public.users where id = ${r.userId}`
    expect(profile).toEqual({ tenant_id: r.tenantId, email: 'admin@registro.test', role: 'admin' })
    const [acc] = await c.admin`
      select provider_id, account_id, password from auth.account where user_id = ${r.userId}`
    expect(acc?.provider_id).toBe('credential')
    expect(acc?.account_id).toBe(r.userId)
    expect(
      await verifyPassword({ hash: acc?.password as string, password: 'Registro123!Dev' }),
    ).toBe(true)
    const [audit] =
      await c.admin`select action from public.audit_log where tenant_id = ${r.tenantId}`
    expect(audit?.action).toBe('tenant.registered')
    // ya no existe la revisión previa de inmobiliarias nuevas (columnas borradas en 0291).
    const [cols] = await c.admin`
      select count(*)::int as n from information_schema.columns
       where table_schema = 'public' and table_name = 'tenants' and column_name like 'moderation%'`
    expect(cols?.n).toBe(0)
  })

  it('slug o correo repetidos fallan sin dejar nada a medias', async () => {
    expect(
      await codeOf(
        registerTenantWithAdmin(c.adminDb.db, {
          tenant: { name: 'Otra', slug: 'registro-uno' },
          admin: { email: 'nuevo@registro.test', fullName: 'Nuevo', passwordHash },
        }),
      ),
    ).toBe('slug_taken')
    const [none] =
      await c.admin`select count(*)::int as n from auth."user" where email = 'nuevo@registro.test'`
    expect(none?.n).toBe(0)

    expect(
      await codeOf(
        registerTenantWithAdmin(c.adminDb.db, {
          tenant: { name: 'Dos', slug: 'registro-dos' },
          admin: { email: 'admin@registro.test', fullName: 'Repetido', passwordHash },
        }),
      ),
    ).toBe('email_taken')
    const [noTenant] =
      await c.admin`select count(*)::int as n from public.tenants where slug = 'registro-dos'`
    expect(noTenant?.n).toBe(0)
  })

  it('enlaza un usuario de Better Auth existente (una sola vez)', async () => {
    const [u] = await c.admin`
      insert into auth."user" (name, email) values ('Beto', 'beto@registro.test') returning id`
    const input = {
      tenant: { name: 'Registro Tres', slug: 'registro-tres' },
      admin: { email: 'beto@registro.test', fullName: 'Beto', authUserId: u?.id as string },
    }
    const r = await registerTenantWithAdmin(c.adminDb.db, input)
    expect(r.userId).toBe(u?.id)
    expect(
      await codeOf(
        registerTenantWithAdmin(c.adminDb.db, {
          ...input,
          tenant: { name: 'Registro Cuatro', slug: 'registro-cuatro' },
        }),
      ),
    ).toBe('profile_exists')
  })

  it('valida la entrada', async () => {
    const base = { admin: { email: 'v@registro.test', fullName: 'Val', passwordHash } }
    expect(
      await codeOf(
        registerTenantWithAdmin(c.adminDb.db, {
          ...base,
          tenant: { name: 'Mal', slug: 'Con Espacios' },
        }),
      ),
    ).toBe('invalid_input')
    expect(
      await codeOf(
        registerTenantWithAdmin(c.adminDb.db, {
          tenant: { name: 'Sin clave', slug: 'registro-sin-clave' },
          admin: { email: 'v@registro.test', fullName: 'Val' },
        }),
      ),
    ).toBe('invalid_input')
  })
})
