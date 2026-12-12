import { createHmac } from 'node:crypto'
import type { PartnerRequestApproveResult, PropertyDetail } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../../src/db/client'
import { grantPlatformAdmin } from '../../../src/modules/platform/admins'
import { urls } from '../../support/db/helpers'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  PASSWORD,
  registerTenant,
  TEST_DOMAIN,
  uniq,
} from '../../support/int-app'

/*
 * Alta de inmobiliarias SIN revisión previa (la inmobiliaria no
 * debe esperar a que alguien acepte). La retención de las primeras N publicaciones ya no
 * existe: una inmobiliaria nueva (registro público o "aprobar y crear" de la consola) publica
 * al instante desde su primera propiedad.
 */

let t: IntApp
let owner: ReturnType<typeof createSqlClient>
let platform: Client

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  }
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

function totp(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret') ?? ''
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)))
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const o = (h.at(-1) ?? 0) & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0')
}

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN })
  owner = createSqlClient(urls().owner, { max: 1 })
  // Superadministrador con 2FA (obligatoria para la consola).
  const host = await registerTenant(t.app, `Revisión Host ${uniq()}`)
  platform = host.client
  expect(await grantPlatformAdmin(owner, host.email, 'test')).toMatchObject({ ok: true })
  const enable = await platform.post('/auth/two-factor/enable', { password: PASSWORD })
  const uri = (enable.body as unknown as { totpURI: string }).totpURI
  expect((await platform.post('/auth/two-factor/verify-totp', { code: totp(uri) })).status).toBe(
    200,
  )
}, 120_000)

afterAll(async () => {
  await t.su`delete from public.partner_requests where email like ${`%@${TEST_DOMAIN}`}`
  await cleanupTestData(t.admin)
  await owner.end({ timeout: 5 })
  await t.close()
})

describe('inmobiliaria nueva: publica al instante', () => {
  it('registro público: sus primeras publicaciones salen publicadas, sin revisión', async () => {
    const a = await registerTenant(t.app, `Revisión Registro ${uniq()}`)
    for (const n of [1, 2, 3, 4]) {
      const prop = await a.client.post<PropertyDetail>('/v1/properties', {
        title: `Apartamento recién llegado ${n}`,
        propertyType: 'apartment',
        operationType: 'sale',
        price: 300000000,
        city: 'Medellín',
        state: 'Antioquia',
      })
      expect(prop.status).toBe(201)
      expect(prop.body.data.moderation).toMatchObject({ status: 'approved', reason: null })
    }
    const [row] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.properties
       where tenant_id = ${a.tenantId} and moderation_status = 'approved' and alert_status is null`
    expect(row?.n).toBe(4)
  })

  it('consola de plataforma ("aprobar y crear"): sin modo de revisión previa', async () => {
    const [req] = await t.admin<{ id: string }[]>`
      insert into public.partner_requests
        (company_name, nit, contact_name, contact_role, email, phone, cities, property_range,
         site_or_social, message, status, consent_at, ip)
      values ('Inmobiliaria Revisión', '900123456-7', 'Marta Gil', 'Gerente',
        ${`solicitud-${uniq()}@${TEST_DOMAIN}`}, '+573005550101', 'Medellín', '21-100',
        'https://instagram.com/x', 'Queremos publicar', 'new', now(), '203.0.113.9')
      returning id`
    const r = await platform.post<PartnerRequestApproveResult>(
      `/platform/partner-requests/${req?.id}/approve`,
      {
        tenantName: `Revisión Consola ${uniq()}`,
        slug: `revision-${uniq()}`,
        city: 'Medellín',
        portalEnabled: true,
        contactNumber: '+573005550103',
        adminFullName: 'Marta Gil',
        adminEmail: `revision-admin-${uniq()}@${TEST_DOMAIN}`,
        adminPhone: '+573005550101',
      },
    )
    expect(r.status).toBe(201)
    expect(r.body.data.tenant).not.toHaveProperty('moderationMode')
    expect(r.body.data.tenant).not.toHaveProperty('moderationReviewsRemaining')
  })
})
