import { randomInt } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  PASSWORD,
  registerTenant,
} from '../support/int-app'
import { DOWN_REDIS_URL, REDIS_TEST_URL } from '../support/redis'
import { currentStep, freshStep, totpAt, wrongTotp } from '../support/totp'

/*
 * fuerza bruta de la verificación en dos pasos y bloqueo de login, en los TRES modos:
 * sin Redis (PostgreSQL), con Redis caído (debe degradar a PostgreSQL y seguir bloqueando) y con
 * Redis real (`REDIS_TEST_URL`, ver tests/support/redis.ts). Cada prueba usa su propia IP
 * (X-Forwarded-For aleatoria) para no compartir contadores.
 */

const MODES = [
  { name: 'sin Redis (PostgreSQL)', url: undefined, store: 'postgres', skip: false },
  {
    name: 'Redis caído (respaldo en PostgreSQL)',
    url: DOWN_REDIS_URL,
    store: 'postgres',
    skip: false,
  },
  { name: 'Redis', url: REDIS_TEST_URL, store: 'redis', skip: !REDIS_TEST_URL },
] as const

const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`

for (const mode of MODES) {
  describe.skipIf(mode.skip)(`2FA y login — ${mode.name}`, () => {
    let t: IntApp
    /** Misma app con 3 fallos por IP (prueba del límite por IP entre usuarios). */
    let tIp: IntApp

    beforeAll(async () => {
      const env: Record<string, string> = mode.url ? { REDIS_URL: mode.url } : {}
      t = await buildIntApp(env, { constants: { AUTH_LOCKOUT_ACCOUNT_MAX: 3 } })
      tIp = await buildIntApp(env, { constants: { AUTH_MFA_LOCKOUT_IP_MAX: 3 } })
      if (mode.store === 'redis') {
        expect(await t.deps.redis?.whenReady(5000)).toBe(true)
        expect(await tIp.deps.redis?.whenReady(5000)).toBe(true)
      }
    })
    afterAll(async () => {
      await cleanupTestData(t.admin)
      await Promise.all([t.close(), tIp.close()])
    })

    /** Usuario con 2FA activa (la activa con el código del paso `step - 1`). */
    async function userWithTwoFactor(app: IntApp, step: number) {
      const { client, email } = await registerTenant(app.app)
      const enable = await client.post('/auth/two-factor/enable', { password: PASSWORD })
      const uri = (enable.body as unknown as { totpURI: string; backupCodes: string[] }).totpURI
      const backupCodes = (enable.body as unknown as { backupCodes: string[] }).backupCodes
      const ok = await client.post('/auth/two-factor/verify-totp', { code: totpAt(uri, step - 1) })
      expect(ok.status).toBe(200)
      return { email, uri, backupCodes }
    }

    /** Paso 1 del login (contraseña) desde `ip`: devuelve el cliente con el reto 2FA. */
    async function challenge(app: IntApp, email: string, ip: string) {
      const c = new Client(app.app)
      const res = await c.call('POST', '/auth/sign-in/email', {
        json: { email, password: PASSWORD },
        headers: { 'X-Forwarded-For': ip },
      })
      expect(res.body).toMatchObject({ twoFactorRedirect: true })
      return c
    }

    const verify = (c: Client, ip: string, code: string, backup = false) =>
      c.call(
        'POST',
        backup ? '/auth/two-factor/verify-backup-code' : '/auth/two-factor/verify-totp',
        { json: { code }, headers: { 'X-Forwarded-For': ip } },
      )

    async function eventsOf(app: IntApp, email: string) {
      return app.admin<{ type: string; reason: string | null }[]>`
        select type, reason from auth.auth_event
        where user_id = (select id from auth."user" where email = ${email})
        order by created_at`
    }

    async function throttleRows(app: IntApp, like: string) {
      const [row] = await app.admin<{ n: number }[]>`
        select count(*)::int as n from auth.login_throttle where key like ${like}`
      return row?.n ?? 0
    }

    it('fuerza bruta del TOTP: 5 fallos → 429 genérico, reto anulado, auditoría y aviso; sigue bloqueado con el código correcto', async () => {
      await freshStep()
      const step = currentStep()
      const ip = randomIp()
      const { email, uri } = await userWithTwoFactor(t, step)
      const c = await challenge(t, email, ip)
      for (let i = 0; i < 4; i++) {
        const bad = await verify(c, ip, wrongTotp(uri))
        expect(bad.status).toBe(401)
        expect(bad.body).toMatchObject({ code: 'INVALID_CODE' })
      }
      const fifth = await verify(c, ip, wrongTotp(uri))
      expect(fifth.status).toBe(429)
      expect(fifth.body).toMatchObject({ code: 'TOO_MANY_ATTEMPTS', retryAfter: 60 })
      expect(fifth.headers.get('retry-after')).toBe('60')

      // El reto quedó anulado: ni con el código correcto (hay que volver a poner la contraseña).
      const sameChallenge = await verify(c, ip, totpAt(uri, step))
      expect(sameChallenge.status).toBe(401)
      expect(sameChallenge.body).toMatchObject({ code: 'INVALID_TWO_FACTOR_COOKIE' })
      // Un reto nuevo, desde OTRA IP y con el código correcto: el usuario sigue bloqueado.
      const otherIp = randomIp()
      const again = await verify(await challenge(t, email, otherIp), otherIp, totpAt(uri, step))
      expect(again.status).toBe(429)
      expect(again.body).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' })
      expect((again.body as unknown as { message: string }).message).toMatch(
        /^Demasiados códigos incorrectos/,
      )

      const events = await eventsOf(t, email)
      expect(events.filter((e) => e.type === 'mfa_failed')).toHaveLength(5)
      expect(events.filter((e) => e.type === 'mfa_locked').map((e) => e.reason)).toEqual([
        'totp:lock_started',
        'totp:blocked',
      ])
      await t.deps.auth.security.flush()
      expect(t.outbox.filter((m) => m.to === email).map((m) => m.subject)).toContain(
        'Intentos fallidos de verificación en Bizzgrowth ARM',
      )
      // Dónde quedó el contador: Redis o el respaldo en PostgreSQL.
      const [owner] = await t.admin<{ id: string }[]>`
        select id from auth."user" where email = ${email}`
      const pgRows = await throttleRows(t, `2fa:totp:u:${owner?.id}`)
      if (mode.store === 'redis') expect(pgRows).toBe(0)
      else expect(pgRows).toBeGreaterThan(0)
    })

    it('anti-replay: un código aceptado no vale otra vez (responde igual que uno incorrecto) y dos peticiones simultáneas con el mismo código: solo una entra', async () => {
      await freshStep()
      const step = currentStep()
      const ip = randomIp()
      const { email, uri } = await userWithTwoFactor(t, step)

      // El código de la activación (paso - 1) sigue dentro de la ventana, pero ya se usó.
      const c1 = await challenge(t, email, ip)
      const replay = await verify(c1, ip, totpAt(uri, step - 1))
      const wrong = await verify(c1, ip, wrongTotp(uri))
      expect(replay.status).toBe(401)
      expect(replay.body).toEqual(wrong.body)
      expect((await verify(c1, ip, totpAt(uri, step))).status).toBe(200)
      expect((await c1.get('/auth/me')).status).toBe(200)

      // Dos retos a la vez con el MISMO código nuevo (paso + 1).
      const [a, b] = await Promise.all([challenge(t, email, ip), challenge(t, email, ip)])
      const code = totpAt(uri, step + 1)
      const results = await Promise.all([verify(a, ip, code), verify(b, ip, code)])
      expect(results.map((r) => r.status).sort()).toEqual([200, 401])

      const reasons = (await eventsOf(t, email)).map((e) => e.reason)
      expect(reasons).toContain('totp_replay')
    })

    it('códigos de recuperación: 5 fallos → bloqueo propio (el válido tampoco entra); el TOTP sigue disponible', async () => {
      await freshStep()
      const step = currentStep()
      const ip = randomIp()
      const { email, uri, backupCodes } = await userWithTwoFactor(t, step)
      const c = await challenge(t, email, ip)
      for (let i = 0; i < 4; i++) {
        expect((await verify(c, ip, `zzzzz-${10000 + i}`, true)).status).toBe(401)
      }
      expect((await verify(c, ip, 'zzzzz-99999', true)).status).toBe(429)
      const blocked = await verify(await challenge(t, email, ip), ip, backupCodes[0] ?? '', true)
      expect(blocked.status).toBe(429)
      expect(blocked.body).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' })
      // Contadores separados: el código de la app de autenticación sigue sirviendo.
      const totpOk = await verify(await challenge(t, email, ip), ip, totpAt(uri, step))
      expect(totpOk.status).toBe(200)
      // Y el acierto borró los fallos del usuario: el código de recuperación vuelve a servir.
      const backupOk = await verify(await challenge(t, email, ip), ip, backupCodes[0] ?? '', true)
      expect(backupOk.status).toBe(200)
    })

    it('por IP: los fallos contra varias cuentas desde la misma IP bloquean esa IP (no las demás)', async () => {
      await freshStep()
      const step = currentStep()
      const ip = randomIp()
      const one = await userWithTwoFactor(tIp, step)
      const two = await userWithTwoFactor(tIp, step)
      const c = await challenge(tIp, one.email, ip)
      expect((await verify(c, ip, wrongTotp(one.uri))).status).toBe(401)
      expect((await verify(c, ip, wrongTotp(one.uri))).status).toBe(401)
      expect((await verify(c, ip, wrongTotp(one.uri))).status).toBe(429)
      // Otro usuario, misma IP, código correcto: bloqueado por la IP.
      const fromIp = await verify(await challenge(tIp, two.email, ip), ip, totpAt(two.uri, step))
      expect(fromIp.status).toBe(429)
      // Desde otra IP entra.
      const otherIp = randomIp()
      const ok = await verify(
        await challenge(tIp, two.email, otherIp),
        otherIp,
        totpAt(two.uri, step),
      )
      expect(ok.status).toBe(200)
    })

    it('bloqueo de login por cuenta (también con la clave correcta) y error genérico', async () => {
      const { email } = await registerTenant(t.app)
      const ip = randomIp()
      const c = new Client(t.app)
      const signIn = (password: string, mail = email) =>
        c.call('POST', '/auth/sign-in/email', {
          json: { email: mail, password },
          headers: { 'X-Forwarded-For': ip },
        })
      const unknown = await signIn('Clave-Equivocada-2026', `nadie-${randomInt(1e9)}@example.test`)
      const wrong = await signIn('Clave-Equivocada-2026')
      expect(unknown.status).toBe(401)
      expect(wrong.body).toEqual(unknown.body)
      await signIn('Clave-Equivocada-2026')
      const third = await signIn('Clave-Equivocada-2026')
      expect(third.status).toBe(401)
      const locked = await signIn(PASSWORD)
      expect(locked.status).toBe(429)
      expect(locked.body).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' })
      const rows = await throttleRows(t, `acct:${email}`)
      expect(rows).toBe(mode.store === 'redis' ? 0 : 1)
    })
  })
}
