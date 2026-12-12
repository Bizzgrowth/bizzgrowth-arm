import { createHmac } from 'node:crypto'
import type {
  ApiKeyCreated,
  AuthEvent,
  AuthSession,
  AuthSessionItem,
  RegisterTenantResult,
  SecurityOverview,
  UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  PASSWORD,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../support/int-app'

/*
 * Controles de seguridad de autenticación (docs/seguridad/CONTROLES.md):
 * error genérico sin enumeración, bloqueo progresivo, registro de eventos, restablecer con
 * token hasheado de un solo uso, confirmación de correo, sesiones, 2FA y cabeceras.
 */

let t: IntApp

const GENERIC = { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Correo o contraseña incorrectos' }
const UA_LINUX =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
const UA_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const UA_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'

beforeAll(async () => {
  t = await buildIntApp(
    { AUTH_REQUIRE_EMAIL_VERIFICATION: 'true' },
    { constants: { AUTH_LOCKOUT_ACCOUNT_MAX: 3, AUTH_LOCKOUT_IP_MAX: 5 } },
  )
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const flush = () => t.deps.auth.security.flush()

function signIn(c: Client, email: string, password: string, headers: Record<string, string> = {}) {
  return c.call<unknown>('POST', '/auth/sign-in/email', { json: { email, password }, headers })
}

function mailsTo(to: string) {
  return t.outbox.filter((m) => m.to === to)
}

/** Ruta + query del enlace de confirmación (`…/api/auth/verify-email?…`) del último correo. */
function verifyPathFromOutbox(to: string): string {
  const mail = [...mailsTo(to)].reverse().find((m) => m.text.includes('/verify-email?token='))
  const m = /https?:\/\/[^\s]+?(\/auth\/verify-email\?[^\s"]+)/.exec(mail?.text ?? '')
  if (!m?.[1]) throw new Error(`sin enlace de confirmación para ${to}`)
  return m[1]
}

/** Registra una inmobiliaria con confirmación de correo y devuelve el admin ya confirmado. */
async function registerVerified(name = `Seguridad ${uniq()}`) {
  const email = `seg-${uniq()}@${TEST_DOMAIN}`
  const anon = new Client(t.app)
  const res = await anon.post<RegisterTenantResult>('/auth/register-tenant', {
    tenantName: name,
    fullName: 'Ana Gómez',
    email,
    password: PASSWORD,
  })
  expect(res.status).toBe(201)
  await flush()
  const client = new Client(t.app)
  const verified = await client.call('GET', verifyPathFromOutbox(email), {
    headers: { 'User-Agent': UA_LINUX },
  })
  expect(verified.status).toBe(302)
  return { client, email }
}

// --- TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s) para las pruebas de 2FA ---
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

function totp(uri: string, offsetSteps = 0): string {
  const secret = new URL(uri).searchParams.get('secret') ?? ''
  const counter = Math.floor(Date.now() / 1000 / 30) + offsetSteps
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(counter))
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const o = (h.at(-1) ?? 0) & 0xf
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString()
  return code.padStart(6, '0')
}

describe('registro con confirmación de correo (sin enumeración)', () => {
  it('no abre sesión, envía el enlace y al confirmarlo inicia sesión', async () => {
    const email = `nuevo-${uniq()}@${TEST_DOMAIN}`
    const anon = new Client(t.app)
    const res = await anon.post<RegisterTenantResult>('/auth/register-tenant', {
      tenantName: `Confirmación ${uniq()}`,
      fullName: 'Laura Restrepo',
      email,
      password: PASSWORD,
    })
    expect(res.status).toBe(201)
    expect(res.body.data).toEqual({
      tenantId: null,
      tenantSlug: null,
      userId: null,
      verificationRequired: true,
    })
    expect(anon.cookie).toBe('')

    // Antes de confirmar: el login responde el error genérico (no "correo sin verificar").
    const early = await signIn(new Client(t.app), email, PASSWORD)
    expect(early.status).toBe(401)
    expect(early.body).toEqual(GENERIC)

    await flush()
    const path = verifyPathFromOutbox(email)
    expect(path).toContain(encodeURIComponent('http://localhost:5180/verify-email'))
    const c = new Client(t.app)
    const verified = await c.call('GET', path)
    expect(verified.status).toBe(302)
    expect(verified.headers.get('location')).toBe('http://localhost:5180/verify-email')
    expect((await c.get('/auth/me')).status).toBe(200)

    // El enlace ya no vuelve a abrir sesión (solo redirige).
    const again = new Client(t.app)
    await again.call('GET', path)
    expect(again.cookie).toBe('')
  })

  it('correo existente y campo trampa: misma respuesta, nada creado, aviso al dueño', async () => {
    const { email } = await registerVerified()
    const body = {
      tenantName: `Duplicada ${uniq()}`,
      fullName: 'Otra Persona',
      email,
      password: PASSWORD,
    }
    const before = mailsTo(email).length
    const dup = await new Client(t.app).post<RegisterTenantResult>('/auth/register-tenant', body)
    expect(dup.status).toBe(201)
    expect(dup.body.data).toEqual({
      tenantId: null,
      tenantSlug: null,
      userId: null,
      verificationRequired: true,
    })
    await flush()
    const notice = mailsTo(email).slice(before)
    expect(notice.map((m) => m.subject)).toEqual([
      'Intento de registro con tu correo en Bizzgrowth ARM',
    ])

    const botEmail = `bot-${uniq()}@${TEST_DOMAIN}`
    const bot = await new Client(t.app).post<RegisterTenantResult>('/auth/register-tenant', {
      ...body,
      email: botEmail,
      website: 'https://spam.example',
    })
    expect(bot.status).toBe(201)
    expect(bot.body.data).toEqual(dup.body.data)
    const [row] =
      await t.admin`select count(*)::int as n from auth."user" where email = ${botEmail}`
    expect(row?.n).toBe(0)
  })

  it('política del servidor: contraseña común y con datos personales', async () => {
    const base = {
      tenantName: `Política ${uniq()}`,
      fullName: 'Carlos Mejía',
      email: `pol-${uniq()}@${TEST_DOMAIN}`,
    }
    const common = await new Client(t.app).post('/auth/register-tenant', {
      ...base,
      password: 'Superman12345',
    })
    expect(common.status).toBe(400)
    expect(common.body.error.code).toBe('PASSWORD_COMPROMISED')
    const personal = await new Client(t.app).post('/auth/register-tenant', {
      ...base,
      password: 'CarlosMejia2026!',
    })
    expect(personal.status).toBe(400)
    expect(personal.body.error.code).toBe('PASSWORD_TOO_WEAK')
    const short = await new Client(t.app).post('/auth/register-tenant', {
      ...base,
      password: 'Corta1!',
    })
    expect(short.status).toBe(400)
    expect(short.body.error.code).toBe('VALIDATION_ERROR')
  })
})

describe('inicio de sesión: error genérico, tiempos y bloqueo progresivo', () => {
  it('correo inexistente, clave errónea y cuenta desactivada responden igual', async () => {
    const { client: admin } = await registerVerified()
    const email = `off-${uniq()}@${TEST_DOMAIN}`
    const inv = await admin.post<UserInviteResult>('/v1/users/invite', {
      email,
      fullName: 'Usuario Desactivado',
      role: 'agent',
    })
    const pw = 'Clave del agente apagado 1'
    expect(
      (
        await new Client(t.app).post('/auth/reset-password', {
          token: tokenFromOutbox(t.outbox, email),
          newPassword: pw,
        })
      ).status,
    ).toBe(200)
    expect((await admin.post(`/v1/users/${inv.body.data.user.id}/deactivate`)).status).toBe(200)

    const cases = [
      { email: `nadie-${uniq()}@${TEST_DOMAIN}`, password: PASSWORD },
      { email: 'admin@andina-propiedades.test', password: 'No es la clave 123' },
      { email, password: pw },
    ]
    const timings: number[] = []
    for (const k of cases) {
      const started = performance.now()
      const res = await signIn(new Client(t.app), k.email, k.password)
      timings.push(performance.now() - started)
      expect(res.status).toBe(401)
      expect(res.body).toEqual(GENERIC)
    }
    // El correo inexistente también calcula un hash argon2 (tiempos del mismo orden). Con una sola
    // muestra, un pico de carga de la máquina rompía la comparación: se toman 2 inexistentes más
    // (correos nuevos: no cuentan para bloqueos ni para la auditoría de abajo) y se compara el MAYOR
    // de los inexistentes con el MENOR de los casos con cuenta real (clave errónea y desactivada).
    for (let i = 0; i < 2; i++) {
      const started = performance.now()
      const res = await signIn(new Client(t.app), `nadie-${uniq()}@${TEST_DOMAIN}`, PASSWORD)
      timings.push(performance.now() - started)
      expect(res.status).toBe(401)
    }
    const [unknownCase = 0, wrong = 0, deactivated = 0, ...moreUnknown] = timings
    const unknown = Math.max(unknownCase, ...moreUnknown)
    expect(unknown).toBeGreaterThan(Math.min(wrong, deactivated) * 0.4)

    const reasons = await t.admin`
      select reason from auth.auth_event
      where type = 'sign_in_failed' and email = any(${cases.map((k) => k.email)})
      order by created_at`
    expect(reasons.map((r) => r.reason)).toEqual([
      'unknown_user',
      'bad_password',
      'account_disabled',
    ])
  })

  it('bloquea la cuenta tras N fallos (aunque luego la clave sea correcta), avisa y se desbloquea al restablecer', async () => {
    const { email } = await registerVerified()
    for (let i = 0; i < 3; i++) {
      const r = await signIn(new Client(t.app), email, `Clave equivocada ${i}x`)
      expect(r.status).toBe(401)
    }
    const locked = await signIn(new Client(t.app), email, PASSWORD)
    expect(locked.status).toBe(429)
    expect(locked.body).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' })
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0)

    // Un correo inexistente bloqueado responde exactamente igual (no revela existencia).
    const ghost = `fantasma-${uniq()}@${TEST_DOMAIN}`
    for (let i = 0; i < 3; i++) await signIn(new Client(t.app), ghost, `Clave equivocada ${i}x`)
    const ghostLocked = await signIn(new Client(t.app), ghost, PASSWORD)
    expect(ghostLocked.status).toBe(429)
    expect(Object.keys(ghostLocked.body as object)).toEqual(Object.keys(locked.body as object))

    await flush()
    expect(mailsTo(email).map((m) => m.subject)).toContain(
      'Intentos fallidos de inicio de sesión en Bizzgrowth ARM',
    )
    expect(mailsTo(ghost)).toHaveLength(0)

    // Desbloqueo por correo: restablecer la contraseña limpia el bloqueo.
    await new Client(t.app).post('/auth/request-password-reset', { email })
    await flush()
    const newPw = 'Clave nueva tras el bloqueo 9'
    expect(
      (
        await new Client(t.app).post('/auth/reset-password', {
          token: tokenFromOutbox(t.outbox, email),
          newPassword: newPw,
        })
      ).status,
    ).toBe(200)
    expect((await signIn(new Client(t.app), email, newPw)).status).toBe(200)

    // El registro nunca guarda contraseñas.
    const leaked = await t.admin`
      select count(*)::int as n from auth.auth_event
      where email = ${email} and (coalesce(reason, '') || coalesce(user_agent, '')) like ${`%${PASSWORD}%`}`
    expect(leaked[0]?.n).toBe(0)
  })

  it('bloqueo por IP ante relleno de credenciales contra muchas cuentas', async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 20}`
    const headers = { 'X-Forwarded-For': ip }
    for (let i = 0; i < 5; i++) {
      const r = await signIn(
        new Client(t.app),
        `ip-${i}-${uniq()}@${TEST_DOMAIN}`,
        'Cualquier cosa 12',
        headers,
      )
      expect(r.status).toBe(401)
    }
    const blocked = await signIn(
      new Client(t.app),
      'admin@caribe-hogar.test',
      'Admin123!Dev',
      headers,
    )
    expect(blocked.status).toBe(429)
    // Desde otra IP la cuenta sigue funcionando.
    const other = await signIn(new Client(t.app), 'admin@caribe-hogar.test', 'Admin123!Dev', {
      'X-Forwarded-For': '192.0.2.10',
    })
    expect(other.status).toBe(200)
  })
})

describe('restablecer contraseña', () => {
  it('token guardado como hash, uno vigente a la vez, cierra todas las sesiones y exige política', async () => {
    const { client, email } = await registerVerified()
    expect((await client.get('/auth/me')).status).toBe(200)

    await new Client(t.app).post('/auth/request-password-reset', { email })
    await flush()
    const first = tokenFromOutbox(t.outbox, email)
    await new Client(t.app).post('/auth/request-password-reset', { email })
    await flush()
    const second = tokenFromOutbox(t.outbox, email)
    expect(second).not.toBe(first)

    const rows = await t.admin`
      select identifier, expires_at from auth.verification
      where identifier like 'reset-password:%' and value = (select id::text from auth."user" where email = ${email})`
    expect(rows).toHaveLength(1)
    expect(rows[0]?.identifier).toMatch(/^reset-password:h:[0-9a-f]{64}$/)
    expect(JSON.stringify(rows)).not.toContain(second)
    // Vence en ~30 minutos.
    const minutes = (new Date(rows[0]?.expires_at).getTime() - Date.now()) / 60_000
    expect(minutes).toBeGreaterThan(28)
    expect(minutes).toBeLessThanOrEqual(30.5)

    // El primer enlace quedó invalidado.
    const old = await new Client(t.app).post('/auth/reset-password', {
      token: first,
      newPassword: 'Una clave valida y larga 1',
    })
    expect(old.status).toBe(400)

    const weak = await new Client(t.app).post('/auth/reset-password', {
      token: second,
      newPassword: 'iloveyou2024',
    })
    expect(weak.status).toBe(400)
    expect(weak.body).toMatchObject({ code: 'PASSWORD_COMPROMISED' })

    const ok = await new Client(t.app).post('/auth/reset-password', {
      token: second,
      newPassword: 'Una clave valida y larga 2',
    })
    expect(ok.status).toBe(200)
    expect((await client.get('/auth/me')).status).toBe(401)
  })

  it('límite por correo: la 4.ª solicitud responde igual pero no envía nada', async () => {
    const limited = await buildIntApp(
      { RATE_LIMIT_ENABLED: 'true' },
      { constants: { RATE_LIMIT_AUTH_MAX: 50 } },
    )
    try {
      const email = 'agente@caribe-hogar.test'
      const before = limited.outbox.filter((m) => m.to === email).length
      const bodies: unknown[] = []
      for (let i = 0; i < 4; i++) {
        const r = await new Client(limited.app).post('/auth/request-password-reset', { email })
        expect(r.status).toBe(200)
        bodies.push(r.body)
      }
      await limited.deps.auth.security.flush()
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1)
      expect(limited.outbox.filter((m) => m.to === email).length - before).toBe(3)
    } finally {
      await limited.close()
    }
  })

  it('cambiar la contraseña exige la actual y la política, y avisa por correo', async () => {
    const { client, email } = await registerVerified()
    const wrong = await client.post('/auth/change-password', {
      currentPassword: 'No es la actual 123',
      newPassword: 'Otra clave valida y larga',
    })
    expect(wrong.status).toBeGreaterThanOrEqual(400)
    const common = await client.post('/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'password12345',
    })
    expect(common.status).toBe(400)
    const okRes = await client.post('/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'Otra clave valida y larga',
      revokeOtherSessions: true,
    })
    expect(okRes.status).toBe(200)
    await flush()
    expect(mailsTo(email).map((m) => m.subject)).toContain('Cambio de contraseña en Bizzgrowth ARM')
  })
})

describe('sesiones, actividad y avisos', () => {
  it('lista sin tokens, cierra otra sesión, cierra las demás y no toca sesiones ajenas', async () => {
    const { client: a, email } = await registerVerified()
    const b = new Client(t.app)
    expect((await signIn(b, email, PASSWORD, { 'User-Agent': UA_IPHONE })).status).toBe(200)

    const list = await a.get<{ items: AuthSessionItem[] }>('/auth/security/sessions')
    expect(list.status).toBe(200)
    expect(list.body.data.items).toHaveLength(2)
    expect(JSON.stringify(list.body)).not.toMatch(/token/i)
    const current = list.body.data.items.find((s) => s.current)
    const phone = list.body.data.items.find((s) => !s.current)
    expect(phone?.device).toMatchObject({ browser: 'Safari', os: 'iOS', mobile: true })

    // Una sesión ajena (otro usuario) no se puede cerrar: 404 como si no existiera.
    const stranger = new Client(t.app)
    await stranger.signIn('admin@andina-propiedades.test', 'Admin123!Dev')
    expect((await stranger.del(`/auth/security/sessions/${phone?.id}`)).status).toBe(404)
    expect((await a.del(`/auth/security/sessions/${current?.id}`)).status).toBe(400)

    expect((await a.del(`/auth/security/sessions/${phone?.id}`)).status).toBe(200)
    expect((await b.get('/auth/me')).status).toBe(401)

    const c = new Client(t.app)
    await signIn(c, email, PASSWORD)
    const revoked = await a.post<{ revoked: number }>('/auth/security/sessions/revoke-others')
    expect(revoked.body.data.revoked).toBe(1)
    expect((await c.get('/auth/me')).status).toBe(401)
    expect((await a.get('/auth/me')).status).toBe(200)

    const events = await a.get<{ items: AuthEvent[] }>('/auth/security/events')
    const types = events.body.data.items.map((e) => e.type)
    expect(types).toEqual(
      expect.arrayContaining(['sign_in', 'session_revoked', 'sessions_revoked']),
    )
  })

  it('aviso de dispositivo nuevo (no en el primero) y preferencia para desactivarlo', async () => {
    const { client, email } = await registerVerified()
    await flush()
    const base = mailsTo(email).length
    // Mismo dispositivo que la confirmación (Linux/Chrome): sin aviso.
    await signIn(new Client(t.app), email, PASSWORD, { 'User-Agent': UA_LINUX })
    await flush()
    expect(mailsTo(email).length).toBe(base)
    // Dispositivo nuevo: aviso.
    await signIn(new Client(t.app), email, PASSWORD, { 'User-Agent': UA_IPHONE })
    await flush()
    expect(
      mailsTo(email)
        .slice(base)
        .map((m) => m.subject),
    ).toEqual(['Nuevo inicio de sesión en Bizzgrowth ARM'])
    // Preferencia apagada: sin aviso.
    const off = await client.patch<SecurityOverview>('/auth/security', { notifyNewSignIn: false })
    expect(off.body.data.notifyNewSignIn).toBe(false)
    await signIn(new Client(t.app), email, PASSWORD, { 'User-Agent': UA_WINDOWS })
    await flush()
    expect(mailsTo(email).length).toBe(base + 1)
  })

  it('vida absoluta de la sesión: a los N días se cierra aunque se use', async () => {
    const { client } = await registerVerified()
    const me = await client.get<{ session: { id: string } }>('/auth/me')
    const id = me.body.data.session.id
    await t.admin`update auth.session set created_at = now() - interval '31 days' where id = ${id}`
    expect((await client.get('/auth/me')).status).toBe(401)
    const [left] = await t.admin`select count(*)::int as n from auth.session where id = ${id}`
    expect(left?.n).toBe(0)
  })

  it('una API key no puede usar /auth/security', async () => {
    const { client } = await registerVerified()
    const created = await client.post<ApiKeyCreated>('/v1/api-keys', {
      name: 'Integración',
      scopes: ['read'],
    })
    expect(created.status).toBe(201)
    const res = await new Client(t.app).call('GET', '/auth/security/sessions', {
      headers: { Authorization: `Bearer ${created.body.data.key}` },
    })
    // Paridad: una API key fuera de /v1 recibe el 404 genérico (no revela que existe).
    expect(res.status).toBe(404)
  })
})

describe('verificación en dos pasos (TOTP)', () => {
  it('activar con QR, códigos de recuperación hasheados, login en dos pasos y desactivar', async () => {
    const { client, email } = await registerVerified()
    const enable = await client.post<{ totpURI: string; backupCodes: string[] }>(
      '/auth/two-factor/enable',
      { password: PASSWORD },
    )
    expect(enable.status).toBe(200)
    const body = enable.body as unknown as { totpURI: string; backupCodes: string[] }
    expect(body.totpURI).toMatch(/^otpauth:\/\/totp\/Bizzgrowth(%20| )ARM:/)
    expect(body.backupCodes).toHaveLength(10)

    // Hasta verificar un código no queda activa.
    expect((await client.get<SecurityOverview>('/auth/security')).body.data.twoFactorEnabled).toBe(
      false,
    )
    const verify = await client.post('/auth/two-factor/verify-totp', { code: totp(body.totpURI) })
    expect(verify.status).toBe(200)
    expect((await client.get<SecurityOverview>('/auth/security')).body.data.twoFactorEnabled).toBe(
      true,
    )

    const [stored] = await t.admin`
      select backup_codes, secret from auth.two_factor
      where user_id = (select id from auth."user" where email = ${email})`
    const codes = JSON.parse(String(stored?.backup_codes)) as string[]
    expect(codes).toHaveLength(10)
    for (const code of codes) expect(code).toMatch(/^h1:[0-9a-f]{64}$/)
    for (const plain of body.backupCodes) expect(String(stored?.backup_codes)).not.toContain(plain)
    expect(String(stored?.secret)).not.toContain(new URL(body.totpURI).searchParams.get('secret'))

    // Login: la contraseña sola no basta.
    const second = new Client(t.app)
    const step1 = await signIn(second, email, PASSWORD)
    expect(step1.status).toBe(200)
    expect(step1.body).toMatchObject({ twoFactorRedirect: true })
    expect((await second.get('/auth/me')).status).toBe(401)
    const bad = await second.post('/auth/two-factor/verify-totp', { code: '000000' })
    expect(bad.status).toBe(401)
    // el código de la activación ya se usó (anti-replay): el del paso siguiente.
    const good = await second.post('/auth/two-factor/verify-totp', {
      code: totp(body.totpURI, 1),
    })
    expect(good.status).toBe(200)
    expect((await second.get('/auth/me')).status).toBe(200)

    // Código de recuperación: sirve una sola vez.
    const backup = body.backupCodes[0] ?? ''
    const third = new Client(t.app)
    await signIn(third, email, PASSWORD)
    expect((await third.post('/auth/two-factor/verify-backup-code', { code: backup })).status).toBe(
      200,
    )
    const fourth = new Client(t.app)
    await signIn(fourth, email, PASSWORD)
    expect(
      (await fourth.post('/auth/two-factor/verify-backup-code', { code: backup })).status,
    ).toBeGreaterThanOrEqual(400)

    const events = await t.admin`
      select type from auth.auth_event
      where user_id = (select id from auth."user" where email = ${email})`
    const types = events.map((e) => e.type)
    expect(types).toEqual(
      expect.arrayContaining(['mfa_enabled', 'sign_in_mfa_challenge', 'mfa_failed', 'sign_in']),
    )

    const disable = await client.post('/auth/two-factor/disable', { password: PASSWORD })
    expect(disable.status).toBe(200)
    await flush()
    expect(mailsTo(email).map((m) => m.subject)).toContain(
      'Verificación en dos pasos en Bizzgrowth ARM',
    )
  })

  it('obligatoria para administradores: /v1 bloqueado hasta activarla y no se puede quitar', async () => {
    const strict = await buildIntApp({ AUTH_REQUIRE_MFA_FOR_ADMINS: 'true' })
    try {
      const email = `mfa-${uniq()}@${TEST_DOMAIN}`
      const admin = new Client(strict.app)
      const reg = await admin.post<RegisterTenantResult>('/auth/register-tenant', {
        tenantName: `MFA ${uniq()}`,
        fullName: 'Admin Estricto',
        email,
        password: PASSWORD,
      })
      expect(reg.status).toBe(201)
      const session = (await admin.get('/auth/get-session')).body as unknown as AuthSession
      expect(session.session.mfaSetupRequired).toBe(true)
      const blocked = await admin.get('/v1/users')
      expect(blocked.status).toBe(403)
      expect(blocked.body.error.code).toBe('MFA_SETUP_REQUIRED')
      expect((await admin.get('/auth/security')).status).toBe(200)

      const enable = await admin.post('/auth/two-factor/enable', { password: PASSWORD })
      const uri = (enable.body as unknown as { totpURI: string }).totpURI
      expect((await admin.post('/auth/two-factor/verify-totp', { code: totp(uri) })).status).toBe(
        200,
      )
      expect((await admin.get('/v1/users')).status).toBe(200)
      const disable = await admin.post('/auth/two-factor/disable', { password: PASSWORD })
      expect(disable.status).toBe(403)
      expect(disable.body).toMatchObject({ code: 'MFA_REQUIRED' })
    } finally {
      await strict.close()
    }
  })
})

describe('2FA obligatoria por inmobiliaria', () => {
  /** Activa la 2FA de la sesión del cliente y devuelve la URI TOTP. */
  async function enableTwoFactor(client: Client) {
    const enable = await client.post('/auth/two-factor/enable', { password: PASSWORD })
    const uri = (enable.body as unknown as { totpURI: string }).totpURI
    expect((await client.post('/auth/two-factor/verify-totp', { code: totp(uri) })).status).toBe(
      200,
    )
    return uri
  }

  async function sessionOf(client: Client) {
    return (await client.get('/auth/get-session')).body as unknown as AuthSession
  }

  it('el admin la exige a su equipo: API y sesión la aplican solo en ESA inmobiliaria', async () => {
    const { client: admin } = await registerVerified()
    const policy = (value: string) =>
      admin.patch('/v1/tenant', { settings: { mfa_required_for: value } })

    // Sin su propia 2FA no puede exigirla a su rol (quedaría bloqueado en el acto).
    const early = await policy('admins')
    expect(early.status).toBe(400)
    expect(early.body.error).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(await sessionOf(admin)).toMatchObject({ session: { mfaRequired: false } })

    await enableTwoFactor(admin)
    const saved = await policy('all')
    expect(saved.status).toBe(200)
    expect(saved.body.data).toMatchObject({ settings: { mfa_required_for: 'all' } })
    expect((await sessionOf(admin)).session).toMatchObject({
      mfaRequired: true,
      mfaSetupRequired: false,
    })
    const overview = await admin.get<SecurityOverview>('/auth/security')
    expect(overview.body.data).toMatchObject({
      twoFactorRequired: true,
      mfaPlatformMinimum: 'none',
    })
    // Exigida a su rol: no la puede desactivar.
    const disable = await admin.post('/auth/two-factor/disable', { password: PASSWORD })
    expect(disable.status).toBe(403)
    expect(disable.body).toMatchObject({ code: 'MFA_REQUIRED' })

    // Un asesor invitado queda en "configura tu 2FA": /v1 → 403 MFA_SETUP_REQUIRED.
    const agentEmail = `mfa-agente-${uniq()}@${TEST_DOMAIN}`
    const inv = await admin.post<UserInviteResult>('/v1/users/invite', {
      email: agentEmail,
      fullName: 'Asesor Con Política',
      role: 'agent',
    })
    expect(inv.status).toBe(201)
    const token = tokenFromOutbox(t.outbox, agentEmail)
    expect(
      (
        await new Client(t.app).post('/auth/reset-password', {
          token,
          newPassword: 'Asesor con clave larga 2026',
        })
      ).status,
    ).toBe(200)
    const agent = new Client(t.app)
    await agent.signIn(agentEmail, 'Asesor con clave larga 2026')
    expect((await sessionOf(agent)).session).toMatchObject({
      mfaRequired: true,
      mfaSetupRequired: true,
    })
    const blocked = await agent.get('/v1/properties')
    expect(blocked.status).toBe(403)
    expect(blocked.body.error.code).toBe('MFA_SETUP_REQUIRED')
    expect((await agent.get('/auth/security')).status).toBe(200)

    // Otra inmobiliaria no se ve afectada.
    const { client: other } = await registerVerified()
    expect((await sessionOf(other)).session).toMatchObject({
      mfaRequired: false,
      mfaSetupRequired: false,
    })
    expect((await other.get('/v1/users')).status).toBe(200)

    // "Solo administradores": el asesor sigue sin 2FA y entra sin volver a iniciar sesión.
    expect((await policy('admins')).status).toBe(200)
    expect((await agent.get('/v1/properties')).status).toBe(200)
    expect((await sessionOf(agent)).session.mfaRequired).toBe(false)

    // Solo el admin cambia la política (el asesor no tiene settings:manage).
    expect(
      (await agent.patch('/v1/tenant', { settings: { mfa_required_for: 'none' } })).status,
    ).toBe(403)

    // Auditado.
    const [audit] = await t.admin<{ diff: { settings?: Record<string, unknown> } }[]>`
      select diff from public.audit_log
      where action = 'tenant.updated' and actor_user_id = (
        select id from auth."user" where email = ${(await sessionOf(admin)).user.email}
      )
      order by created_at desc limit 1`
    expect(audit?.diff.settings).toMatchObject({
      mfa_required_for: { from: 'all', to: 'admins' },
    })
  })

  it('el mínimo de la plataforma manda: con AUTH_REQUIRE_MFA_FOR_ADMINS la opción "none" no libera al admin', async () => {
    const strict = await buildIntApp({ AUTH_REQUIRE_MFA_FOR_ADMINS: 'true' })
    try {
      const admin = new Client(strict.app)
      const reg = await admin.post<RegisterTenantResult>('/auth/register-tenant', {
        tenantName: `Mínimo ${uniq()}`,
        fullName: 'Admin Mínimo',
        email: `min-${uniq()}@${TEST_DOMAIN}`,
        password: PASSWORD,
      })
      expect(reg.status).toBe(201)
      const session = (await admin.get('/auth/get-session')).body as unknown as AuthSession
      expect(session.session).toMatchObject({ mfaRequired: true, mfaSetupRequired: true })
      const overview = await admin.get<SecurityOverview>('/auth/security')
      expect(overview.body.data.mfaPlatformMinimum).toBe('admins')
    } finally {
      await strict.close()
    }
  })
})

describe('superficie y cabeceras', () => {
  it('CSRF: un Origin no permitido se rechaza y no cuenta como intento fallido', async () => {
    const email = `csrf-${uniq()}@${TEST_DOMAIN}`
    const res = await new Client(t.app).call('POST', '/auth/sign-in/email', {
      json: { email, password: PASSWORD },
      headers: { Origin: 'https://evil.example', Cookie: 'inmo.session_token=x' },
    })
    expect(res.status).toBe(403)
    const [row] =
      await t.admin`select count(*)::int as n from auth.login_throttle where key = ${`acct:${email}`}`
    expect(row?.n).toBe(0)
  })

  it('solo los endpoints permitidos de Better Auth; el resto → 404', async () => {
    const { client } = await registerVerified()
    expect((await client.get('/auth/list-sessions')).status).toBe(404)
    expect((await client.post('/auth/update-user', { name: 'X' })).status).toBe(404)
    expect((await client.post('/auth/revoke-sessions')).status).toBe(404)
    expect((await new Client(t.app).post('/auth/sign-up/email', {})).status).toBe(404)
  })

  it('no-store en auth y /v1, noindex en la API y CSP que no ejecuta nada', async () => {
    const { client } = await registerVerified()
    const session = await client.get('/auth/get-session')
    expect(session.headers.get('cache-control')).toBe('no-store')
    expect(session.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    const users = await client.get('/v1/users')
    expect(users.headers.get('cache-control')).toBe('no-store')
    expect(users.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(users.headers.get('x-frame-options')).toBe('DENY')
    expect(users.headers.get('x-content-type-options')).toBe('nosniff')
    const health = await new Client(t.app).get('/health')
    expect(health.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    const config = await new Client(t.app).get('/auth/config')
    expect(config.body.data).toMatchObject({
      captcha: null,
      emailVerificationRequired: true,
      passwordMinLength: 12,
    })
  })
})
