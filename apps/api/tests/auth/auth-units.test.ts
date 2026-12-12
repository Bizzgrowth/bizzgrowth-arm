import pino from 'pino'
import { describe, expect, it } from 'vitest'
import { createAuth } from '../../src/auth/better-auth'
import { parseDevice } from '../../src/auth/device'
import { verifyEmailMail } from '../../src/auth/emails'
import { DEFAULT_THROTTLE, lockSeconds } from '../../src/auth/login-throttle'
import { checkNewPassword, loadCommonPasswords } from '../../src/auth/password-policy'
import { backupCodeStorage, hashBackupCode, hashedResetIdentifier } from '../../src/auth/two-factor'
import { loadEnv } from '../../src/config/env'
import { createDb } from '../../src/db/client'
import { createEmailService } from '../../src/integrations/email'
import { invitationEmail } from '../../src/integrations/email/templates'
import { testEnv } from '../../src/test-env'

describe('política de contraseñas del servidor', () => {
  it('carga la lista local de ~96 000 contraseñas comunes', () => {
    expect(loadCommonPasswords().size).toBeGreaterThan(90_000)
  })

  it('rechaza comunes y sus variantes (mayúsculas, leet, números al final)', () => {
    for (const pw of ['iloveyou2024', 'Superman12345', 'P@ssw0rd2024!!', 'Dragon-1234567']) {
      expect(checkNewPassword(pw).ok, pw).toBe(false)
    }
  })

  it('acepta frases de paso largas sin reglas de composición', () => {
    expect(checkNewPassword('faro verde en la montaña').ok).toBe(true)
    expect(checkNewPassword('mi llave 🔑 del río Cauca').ok).toBe(true)
  })
})

describe('bloqueo progresivo', () => {
  it('1, 2, 4, 8… minutos con tope', () => {
    const o = DEFAULT_THROTTLE
    expect(lockSeconds(4, 5, o)).toBe(0)
    expect(lockSeconds(5, 5, o)).toBe(60)
    expect(lockSeconds(6, 5, o)).toBe(120)
    expect(lockSeconds(8, 5, o)).toBe(480)
    expect(lockSeconds(30, 5, o)).toBe(3600)
  })
})

describe('tokens y códigos guardados como hash', () => {
  it('reset: identificador con SHA-256, idempotente y solo para reset-password', () => {
    const id = hashedResetIdentifier('reset-password:abcDEF123')
    expect(id).toMatch(/^reset-password:h:[0-9a-f]{64}$/)
    expect(hashedResetIdentifier(id ?? '')).toBe(id)
    expect(hashedResetIdentifier('2fa-xyz')).toBeNull()
  })

  it('códigos de recuperación: HMAC idempotente (la lista restante ya son hashes)', async () => {
    const storage = backupCodeStorage('s'.repeat(32))
    const once = await storage.encrypt(JSON.stringify(['abcde-FGHIJ', 'klmno-PQRST']))
    const twice = await storage.encrypt(once)
    expect(twice).toBe(once)
    const list = JSON.parse(await storage.decrypt(once)) as string[]
    expect(list).toContain(hashBackupCode('s'.repeat(32), ' abcde-FGHIJ '))
    expect(once).not.toContain('abcde')
  })
})

describe('dispositivo desde el user-agent', () => {
  it('reconoce navegador, sistema y móvil', () => {
    expect(
      parseDevice(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0',
      ),
    ).toMatchObject({ browser: 'Edge', os: 'Windows', mobile: false, label: 'Edge en Windows' })
    expect(
      parseDevice(
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',
      ),
    ).toMatchObject({ browser: 'Chrome', os: 'Android', mobile: true })
    expect(parseDevice(null)).toMatchObject({ browser: 'Desconocido' })
  })
})

describe('cookies de sesión', () => {
  it('producción: prefijo __Host-, Secure, HttpOnly, SameSite=Lax y Path=/ sin Domain', async () => {
    // El pool no se conecta hasta la primera consulta: aquí solo se lee la configuración.
    const db = createDb('postgres://u:p@127.0.0.1:1/x', { max: 1 })
    const logger = pino({ level: 'silent' })
    const auth = createAuth({
      env: loadEnv({ ...testEnv, NODE_ENV: 'production' }),
      adminDb: db.db,
      email: createEmailService({ from: 'x@y.co', transport: null, logger }),
      logger,
    })
    const ctx = await auth.$context
    const cookie = ctx.authCookies.sessionToken
    expect(cookie.name).toBe('__Host-inmo.session_token')
    expect(cookie.attributes).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    })
    expect(cookie.attributes).not.toHaveProperty('domain')
    await db.close()
  })
})

describe('S-3: el correo de invitación usa la plantilla común del proyecto', () => {
  it('misma estructura que los correos de seguridad, datos escapados y versión de texto', () => {
    const invite = invitationEmail({
      tenantName: 'Sol & <Mar>',
      inviterName: 'Ana',
      inviteeName: 'Luis',
      roleLabel: 'Asesor',
      link: 'https://app.test/reset-password?token=abc&invite=1',
      expiresDays: 7,
    })
    const verify = verifyEmailMail({ name: 'Luis', link: 'https://app.test/v', expiresHours: 24 })
    // Esqueleto común: cabecera de marca, tarjeta, botón y pie idénticos.
    const skeleton = (html: string) =>
      [
        /<p style="[^"]*color:#1c3259">Bizzgrowth <span/,
        /max-width:560px;background:#ffffff;border-radius:12px;padding:32px/,
        /display:inline-block;background:#1c3259;color:#ffffff;text-decoration:none/,
        /Si el botón no funciona, copia y pega este enlace/,
        /Este es un mensaje automático; no respondas a este correo\./,
      ].map((re) => re.test(html))
    expect(skeleton(invite.html)).toEqual([true, true, true, true, true])
    expect(skeleton(verify.html)).toEqual(skeleton(invite.html))
    expect(invite.html).toContain('Sol &amp; &lt;Mar&gt;')
    expect(invite.html).not.toContain('<Mar>')
    expect(invite.html).toContain('token=abc&amp;invite=1')
    expect(invite.subject).toBe('Invitación a Sol & <Mar> en Bizzgrowth ARM')
    expect(invite.text).toContain(
      'Crear mi contraseña: https://app.test/reset-password?token=abc&invite=1',
    )
  })
})
