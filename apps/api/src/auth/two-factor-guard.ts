import { createHmac } from 'node:crypto'
import { ipBucket } from '../lib/ip-bucket'
import type { LockoutStore, LockPolicy } from './lockout-store'

/*
 * PROTECCIÓN DE LA VERIFICACIÓN EN DOS PASOS (; ASVS 6.5.x / 6.3.1, NIST SP 800-63B §5.2.2,
 * RFC 6238 §5.2). Capa propia delante del plugin `twoFactor` de Better Auth, que ya trae:
 * 5 intentos por reto (después hay que volver a escribir la contraseña) y 10 fallos por cuenta →
 * 15 min. Con eso solo, quien tenga la contraseña puede probar ~960 códigos al día (≈ 0,3 % de
 * acertar uno de 6 dígitos cada día, ≈ 8 % al mes). Esta capa:
 *
 *  - Cuenta los fallos del código TOTP y, aparte, los del código de recuperación, por USUARIO y
 *    por IP (IPv6 por /64, SEC-47). Con `userMax` fallos seguidos el usuario queda bloqueado
 *    1 min, luego 2, 4, 8… hasta 1 h, y los fallos se recuerdan 24 h (no basta esperar unos
 *    minutos para tener cupo nuevo): ≈ 30 intentos al día como mucho. La IP, con `ipMax`
 *    (oficinas con varias personas detrás de la misma IP) y una ventana de 1 h.
 *  - Al bloquearse anula el reto en curso: hay que volver a iniciar sesión con la contraseña
 *    (también limitada y registrada).
 *  - Anti-replay: un código TOTP aceptado no vuelve a valer para ese usuario mientras siga
 *    dentro de su ventana (Better Auth acepta ±1 paso de 30 s: como mucho 90 s). La marca se
 *    toma ANTES de verificar (atómica: dos peticiones simultáneas con el mismo código no pasan
 *    las dos) y se suelta si el código era incorrecto. Se guarda un HMAC, nunca el código.
 *  - Mensajes genéricos: un código repetido responde igual que uno incorrecto; el bloqueo, lo
 *    mismo lo cause el usuario o la IP.
 * El acierto borra los fallos del usuario (no los de la IP). Todo vive en el almacén de bloqueos
 * (Redis con respaldo en PostgreSQL): sin Redis sigue funcionando igual.
 */

export type TwoFactorKind = 'totp' | 'backup'

export interface TwoFactorGuardOptions {
  /** Fallos seguidos por usuario (cada tipo de código por separado) antes de bloquear. */
  userMax: number
  /** Fallos por IP: TOTP y recuperación. */
  ipMax: number
  backupIpMax: number
  baseLockSeconds: number
  maxLockSeconds: number
  userWindowSeconds: number
  ipWindowSeconds: number
  /** Vigencia de la marca anti-replay (s): ≥ 90 s (3 pasos de 30 s) más margen de reloj. */
  replayTtlSeconds: number
}

export const DEFAULT_TWO_FACTOR_GUARD: TwoFactorGuardOptions = {
  userMax: 5,
  ipMax: 20,
  backupIpMax: 10,
  baseLockSeconds: 60,
  maxLockSeconds: 3600,
  userWindowSeconds: 86_400,
  ipWindowSeconds: 3600,
  replayTtlSeconds: 120,
}

export interface TwoFactorFailure {
  /** Este fallo dejó bloqueado al usuario o a la IP. */
  lockedNow: boolean
  retryAfter: number
}

export function createTwoFactorGuard(
  store: LockoutStore,
  secret: string,
  opts: TwoFactorGuardOptions = DEFAULT_TWO_FACTOR_GUARD,
) {
  const userKey = (kind: TwoFactorKind, userId: string) => `2fa:${kind}:u:${userId}`
  const ipKey = (kind: TwoFactorKind, ip: string) => `2fa:${kind}:ip:${ipBucket(ip)}`
  const policy = (max: number, windowSeconds: number): LockPolicy => ({
    max,
    windowSeconds,
    baseLockSeconds: opts.baseLockSeconds,
    maxLockSeconds: opts.maxLockSeconds,
  })
  const userPolicy = policy(opts.userMax, opts.userWindowSeconds)
  const ipPolicy = (kind: TwoFactorKind) =>
    policy(kind === 'totp' ? opts.ipMax : opts.backupIpMax, opts.ipWindowSeconds)
  /** Clave HMAC propia (derivada del secreto de Better Auth) para no guardar los códigos. */
  const replayKey = createHmac('sha256', secret).update('inmo:2fa-replay:v1').digest()

  /** Segundos de bloqueo vigente para el usuario o su IP (0 = puede intentar). */
  function lockedFor(kind: TwoFactorKind, userId: string, ip: string): Promise<number> {
    return store.lockedFor([userKey(kind, userId), ipKey(kind, ip)])
  }

  async function fail(kind: TwoFactorKind, userId: string, ip: string): Promise<TwoFactorFailure> {
    const [byUser, byIp] = await Promise.all([
      store.fail(userKey(kind, userId), userPolicy),
      store.fail(ipKey(kind, ip), ipPolicy(kind)),
    ])
    const retryAfter = Math.max(byUser.lockSeconds, byIp.lockSeconds)
    return { lockedNow: retryAfter > 0, retryAfter }
  }

  /** Código correcto: se olvidan los fallos del usuario (de los dos tipos). */
  function succeed(userId: string): Promise<void> {
    return store.clear([userKey('totp', userId), userKey('backup', userId)])
  }

  /**
   * Toma la marca de un solo uso del código TOTP para el usuario. Devuelve la clave (para
   * soltarla si el código resulta incorrecto) o `null` si el código ya se usó (replay).
   */
  async function claimTotp(userId: string, code: string): Promise<string | null> {
    const digest = createHmac('sha256', replayKey).update(`${userId}:${code.trim()}`).digest('hex')
    const key = `2fa-used:${userId}:${digest.slice(0, 32)}`
    return (await store.claim(key, opts.replayTtlSeconds)) ? key : null
  }

  return {
    lockedFor,
    fail,
    succeed,
    claimTotp,
    release: (key: string) => store.release(key),
    options: opts,
  }
}

export type TwoFactorGuard = ReturnType<typeof createTwoFactorGuard>
