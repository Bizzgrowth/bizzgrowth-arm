import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hashBackupCode } from '../../src/auth/two-factor'
import { testEnv } from '../../src/test-env'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  PASSWORD,
  registerTenant,
} from '../support/int-app'

/*
 * Rotación de BETTER_AUTH_SECRET y códigos de recuperación de la 2FA (ROTACION.md §5).
 * Los códigos se guardan como HMAC con el secreto: tras rotarlo, los guardados con el anterior
 * dejaban de valer. Con BETTER_AUTH_SECRET_PREVIOUS (+ …_UNTIL) se aceptan durante la ventana y
 * el código usado se re-guarda con el secreto actual antes de consumirse.
 */

const OLD = 'o'.repeat(40)
const NEW = testEnv.BETTER_AUTH_SECRET
const CODES = ['AAAAA-11111', 'BBBBB-22222', 'CCCCC-33333', 'DDDDD-44444']

let windowApp: IntApp
let closedApp: IntApp
let noWindowApp: IntApp
let email = ''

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

async function storedCodes(): Promise<string[]> {
  const [row] = await windowApp.admin<{ backup_codes: string }[]>`
    select backup_codes from auth.two_factor
    where user_id = (select id from auth."user" where email = ${email})`
  return JSON.parse(row?.backup_codes ?? '[]') as string[]
}

/** Inicia sesión (paso 1) en la app dada y prueba un código de recuperación (paso 2). */
async function useBackupCode(app: IntApp, code: string): Promise<number> {
  const c = new Client(app.app)
  const step1 = await c.call<unknown>('POST', '/auth/sign-in/email', {
    json: { email, password: PASSWORD },
  })
  expect(step1.body).toMatchObject({ twoFactorRedirect: true })
  return (await c.post('/auth/two-factor/verify-backup-code', { code })).status
}

beforeAll(async () => {
  const inADay = new Date(Date.now() + 86_400_000).toISOString()
  const anHourAgo = new Date(Date.now() - 3_600_000).toISOString()
  windowApp = await buildIntApp({
    BETTER_AUTH_SECRET_PREVIOUS: OLD,
    BETTER_AUTH_SECRET_PREVIOUS_UNTIL: inADay,
  })
  closedApp = await buildIntApp({
    BETTER_AUTH_SECRET_PREVIOUS: OLD,
    BETTER_AUTH_SECRET_PREVIOUS_UNTIL: anHourAgo,
  })
  noWindowApp = await buildIntApp()

  const admin = await registerTenant(windowApp.app)
  email = admin.email
  const enable = await admin.client.post('/auth/two-factor/enable', { password: PASSWORD })
  const uri = (enable.body as unknown as { totpURI: string }).totpURI
  expect(
    (await admin.client.post('/auth/two-factor/verify-totp', { code: totp(uri) })).status,
  ).toBe(200)
  // Estado justo después de rotar: los códigos guardados son HMAC con el secreto ANTERIOR.
  const legacy = JSON.stringify(CODES.map((c) => hashBackupCode(OLD, c)))
  await windowApp.admin`
    update auth.two_factor set backup_codes = ${legacy}
    where user_id = (select id from auth."user" where email = ${email})`
})

afterAll(async () => {
  await cleanupTestData(windowApp.admin)
  await Promise.all([windowApp.close(), closedApp.close(), noWindowApp.close()])
})

describe('códigos de recuperación durante la rotación de BETTER_AUTH_SECRET', () => {
  it('sin ventana (comportamiento anterior) o con la ventana vencida, el código viejo no vale', async () => {
    expect(await useBackupCode(noWindowApp, CODES[0] ?? '')).toBeGreaterThanOrEqual(400)
    expect(await useBackupCode(closedApp, CODES[0] ?? '')).toBeGreaterThanOrEqual(400)
    // Nada se re-guardó: siguen los cuatro hashes con el secreto anterior.
    expect(await storedCodes()).toEqual(CODES.map((c) => hashBackupCode(OLD, c)))
  })

  it('con la ventana abierta: vale una sola vez y no toca los demás códigos', async () => {
    expect(await useBackupCode(windowApp, CODES[0] ?? '')).toBe(200)
    const after = await storedCodes()
    // El usado se consumió (ni con el hash viejo ni con el nuevo); los otros, intactos.
    expect(after).toEqual(CODES.slice(1).map((c) => hashBackupCode(OLD, c)))
    expect(after).not.toContain(hashBackupCode(NEW, CODES[0] ?? ''))
    expect(await useBackupCode(windowApp, CODES[0] ?? '')).toBeGreaterThanOrEqual(400)
    // Otro código viejo también entra dentro de la ventana.
    expect(await useBackupCode(windowApp, CODES[1] ?? '')).toBe(200)
    expect(await storedCodes()).toEqual(CODES.slice(2).map((c) => hashBackupCode(OLD, c)))
  })

  it('un código inventado sigue fallando y no modifica nada', async () => {
    const before = await storedCodes()
    expect(await useBackupCode(windowApp, 'ZZZZZ-99999')).toBeGreaterThanOrEqual(400)
    expect(await storedCodes()).toEqual(before)
  })
})
