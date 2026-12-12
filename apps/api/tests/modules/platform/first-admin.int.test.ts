import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, createSqlClient } from '../../../src/db/client'
import { grantPlatformAdmin } from '../../../src/modules/platform/admins'
import { createFirstAdmin } from '../../../src/modules/platform/first-admin'
import { urls } from '../../support/db/helpers'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  TEST_DOMAIN,
  uniq,
} from '../../support/int-app'

/*
 * Primera inmobiliaria desde la terminal (`platform-admin --crear`): crea inmobiliaria y
 * administrador con contraseña temporal y correo verificado; con esa contraseña se entra al
 * panel y el rol dueño puede hacerlo superadministrador.
 */

let t: IntApp
let adminDb: ReturnType<typeof createDb>
let owner: ReturnType<typeof createSqlClient>

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN })
  adminDb = createDb(urls().admin, { max: 1 })
  owner = createSqlClient(urls().owner, { max: 1 })
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await adminDb.close()
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('primer administrador desde la terminal', () => {
  it('crea inmobiliaria y administrador que entra con la contraseña temporal', async () => {
    const email = `primero-${uniq()}@${TEST_DOMAIN}`
    const name = `Inmobiliaria Primera ${uniq()}`
    const created = await createFirstAdmin(adminDb.db, {
      email: email.toUpperCase(),
      fullName: 'Persona Uno',
      tenantName: name,
    })
    expect(created.password.length).toBeGreaterThanOrEqual(20)
    expect(created.slug).toMatch(/^inmobiliaria-primera-/)

    const [row] = await t.admin<{ verified: boolean; role: string; tenant: string }[]>`
      select u.email_verified as verified, p.role, tn.name as tenant
      from auth."user" u
      join public.users p on p.id = u.id
      join public.tenants tn on tn.id = p.tenant_id
      where u.id = ${created.userId}`
    expect(row).toEqual({ verified: true, role: 'admin', tenant: name })

    const client = new Client(t.app)
    await client.signIn(email, created.password)
    expect(await grantPlatformAdmin(owner, email, 'test')).toMatchObject({ ok: true })
  })

  it('un segundo alta con el mismo nombre usa otro slug', async () => {
    const name = `Repetida ${uniq()}`
    const a = await createFirstAdmin(adminDb.db, {
      email: `a-${uniq()}@${TEST_DOMAIN}`,
      fullName: 'Persona Dos',
      tenantName: name,
    })
    const b = await createFirstAdmin(adminDb.db, {
      email: `b-${uniq()}@${TEST_DOMAIN}`,
      fullName: 'Persona Tres',
      tenantName: name,
    })
    expect(b.slug).not.toBe(a.slug)
  })
})
