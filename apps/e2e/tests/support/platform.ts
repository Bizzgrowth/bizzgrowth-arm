import { createHmac } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { E2E_EXTRA } from '../../stack/extra-users'
import { PLATFORM_TOTP_FILE, PLATFORM_TOTP_STEPS_DIR, WEB_URL } from '../../stack/stack'

/*
 * SUPERADMINISTRADOR de la consola (`/plataforma`), creado por `stack/platform-seed.ts`. La 2FA
 * es obligatoria: la primera prueba que entra la activa por la API (igual que la pantalla de
 * Seguridad) y guarda el secreto TOTP en la carpeta del stack para las siguientes.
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

/** Código TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s) del secreto en base32 para el paso `step`. */
function totpAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const o = (h.at(-1) ?? 0) & 0xf
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0')
}

/**
 * Código de un paso que nadie usó todavía. Desde cada código TOTP vale UNA vez por usuario
 * (anti-replay) y varias pruebas entran como el mismo superadministrador en pocos segundos: cada
 * proceso reserva su paso creando un archivo de forma atómica (`wx`). Se usan el paso actual y el
 * siguiente (los dos siguen valiendo aunque el reloj cambie de paso a mitad); si ambos están
 * tomados, espera al paso nuevo.
 */
async function freshTotp(secret: string): Promise<string> {
  mkdirSync(PLATFORM_TOTP_STEPS_DIR, { recursive: true })
  const deadline = Date.now() + 70_000
  while (Date.now() < deadline) {
    const now = Math.floor(Date.now() / 1000 / 30)
    for (const step of [now, now + 1]) {
      try {
        closeSync(openSync(path.join(PLATFORM_TOTP_STEPS_DIR, String(step)), 'wx'))
        return totpAt(secret, step)
      } catch {
        // Paso ya reservado por otra prueba.
      }
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error('sin paso TOTP libre para el superadministrador')
}

const headers = { Origin: WEB_URL }

/** Inicia sesión como superadministrador (cookie en el contexto de `page`), con su 2FA. */
export async function loginPlatform(page: Page) {
  const { email } = E2E_EXTRA.platform
  const password = E2E_EXTRA.password
  const res = await page.request.post('/api/auth/sign-in/email', {
    data: { email, password },
    headers,
  })
  expect(res.status(), `login ${email}`).toBe(200)
  const body = (await res.json()) as { twoFactorRedirect?: boolean }
  if (body.twoFactorRedirect) {
    expect(existsSync(PLATFORM_TOTP_FILE), 'secreto TOTP del superadministrador').toBe(true)
    const secret = readFileSync(PLATFORM_TOTP_FILE, 'utf8').trim()
    const verify = await page.request.post('/api/auth/two-factor/verify-totp', {
      data: { code: await freshTotp(secret) },
      headers,
    })
    expect(verify.status(), '2FA del superadministrador').toBe(200)
    return
  }
  // Primera vez en esta base: activar la 2FA (obligatoria para la consola).
  const enable = await page.request.post('/api/auth/two-factor/enable', {
    data: { password },
    headers,
  })
  expect(enable.status(), 'activar 2FA').toBe(200)
  const uri = ((await enable.json()) as { totpURI: string }).totpURI
  const secret = new URL(uri).searchParams.get('secret') ?? ''
  const verify = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: await freshTotp(secret) },
    headers,
  })
  expect(verify.status(), 'confirmar 2FA').toBe(200)
  writeFileSync(PLATFORM_TOTP_FILE, secret)
}
