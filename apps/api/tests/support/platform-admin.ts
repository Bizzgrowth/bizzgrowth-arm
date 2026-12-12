import { createHmac } from 'node:crypto'
import { expect } from 'vitest'
import type { createSqlClient } from '../../src/db/client'
import { grantPlatformAdmin } from '../../src/modules/platform/admins'
import { type Client, type IntApp, PASSWORD, registerTenant, uniq } from './int-app'

/*
 * Superadministrador de plataforma para las pruebas de integración: inmobiliaria anfitriona +
 * permiso de plataforma + 2FA (obligatoria para la consola) con TOTP calculado aquí (RFC 6238).
 */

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

export function totp(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret') ?? ''
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)))
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const o = (h.at(-1) ?? 0) & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0')
}

/** Cliente con sesión de superadministrador (2FA ya verificada). */
export async function platformAdminClient(
  t: Pick<IntApp, 'app'>,
  owner: ReturnType<typeof createSqlClient>,
  name = `Plataforma ${uniq()}`,
): Promise<Client> {
  const host = await registerTenant(t.app, name)
  expect(await grantPlatformAdmin(owner, host.email, 'test')).toMatchObject({ ok: true })
  const enable = await host.client.post('/auth/two-factor/enable', { password: PASSWORD })
  const uri = (enable.body as unknown as { totpURI: string }).totpURI
  expect((await host.client.post('/auth/two-factor/verify-totp', { code: totp(uri) })).status).toBe(
    200,
  )
  return host.client
}
