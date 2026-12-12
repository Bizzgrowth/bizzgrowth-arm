import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED_PASSWORDS } from '../../../src/db/seed/data'
import { seedDatabase } from '../../../src/db/seed/index'
import { verifyPassword } from '../../../src/lib/password'
import { type Clients, connect, seed, tenantTables } from '../../support/db/helpers'

let c: Clients
beforeAll(async () => {
  c = connect()
  // La base puede venir de otros archivos del mismo trabajador: se deja en el estado del
  // seed antes de medir que una segunda corrida no cambia nada.
  await seedDatabase(c.adminDb.db)
})
afterAll(async () => {
  await c.close()
})

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const t of [...(await tenantTables(c.admin)), 'tenants', 'spam_numbers']) {
    const [r] = await c.admin.unsafe(`select count(*)::int as n from public.${t}`)
    out[t] = r?.n as number
  }
  const [u] = await c.admin`select count(*)::int as n from auth."user"`
  out['auth.user'] = u?.n as number
  return out
}

describe('seed de desarrollo', () => {
  it('es idempotente: correrlo de nuevo no cambia nada', async () => {
    const before = await counts()
    await seedDatabase(c.adminDb.db)
    expect(await counts()).toEqual(before)
  })

  it('2 tenants con 3 roles, 15 propiedades, leads y citas en todos los estados', async () => {
    for (const t of ['andina', 'caribe'] as const) {
      const id = seed.tenant(t)
      const [r] = await c.admin`
        select
          (select count(*)::int from public.users where tenant_id = ${id}) as users,
          (select count(distinct role)::int from public.users where tenant_id = ${id}) as roles,
          (select count(*)::int from public.properties where tenant_id = ${id}) as props,
          (select count(distinct status)::int from public.leads where tenant_id = ${id}) as lead_statuses,
          (select count(distinct status)::int from public.appointments where tenant_id = ${id}) as appt_statuses,
          (select count(*)::int from public.whatsapp_channels
             where tenant_id = ${id} and provider = 'evolution' and status = 'disconnected'
               and credentials_encrypted is null) as channels`
      expect(r).toEqual({
        users: 3,
        roles: 3,
        props: 15,
        lead_statuses: 7,
        appt_statuses: 7,
        channels: 1,
      })
    }
  })

  it('las contraseñas documentadas funcionan (argon2id)', async () => {
    const [acc] = await c.admin`
      select a.password from auth.account a where a.user_id = ${seed.user('caribe', 'read_only')}`
    expect(acc?.password).toMatch(/^\$argon2id\$/)
    expect(
      await verifyPassword({ hash: acc?.password as string, password: SEED_PASSWORDS.read_only }),
    ).toBe(true)
  })
})
