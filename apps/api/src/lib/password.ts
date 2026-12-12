import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@inmobiliaria/contracts'
import { hash, verify } from '@node-rs/argon2'

/**
 * Hash de contraseñas con argon2id (ASVS 11.4.2 / OWASP Password Storage Cheat Sheet:
 * m=19 MiB, t=2, p=1 es la configuración mínima recomendada; sal aleatoria de 16 bytes por
 * hash, incluida en el formato PHC `$argon2id$v=19$m=19456,t=2,p=1$…`).
 * Se conecta a Better Auth así:
 *   emailAndPassword: { enabled: true, password: { hash: hashPassword, verify: verifyPassword } }
 *
 * La contraseña se normaliza a NFKC antes de hashear y verificar (ASVS 6.2.9: Unicode
 * permitido; "ñ" compuesta o descompuesta es la misma clave). La POLÍTICA (longitud mínima,
 * comunes…) no se aplica aquí: Better Auth también llama a `hash` con lo que escriba quien
 * intenta entrar con un correo inexistente (hash ficticio para igualar tiempos) y eso nunca
 * debe fallar. La política vive en `src/auth/password-policy.ts`.
 */
const OPTIONS = {
  algorithm: 2, // Argon2id
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const

export const MIN_PASSWORD_LENGTH = PASSWORD_MIN_LENGTH
export const MAX_PASSWORD_LENGTH = PASSWORD_MAX_LENGTH
/** Tope duro para no hashear entradas gigantes (DoS); Better Auth ya corta en 128. */
const HARD_MAX_LENGTH = 1024

export async function hashPassword(password: string): Promise<string> {
  if (password.length > HARD_MAX_LENGTH) throw new RangeError('Contraseña demasiado larga')
  return hash(password.normalize('NFKC'), OPTIONS)
}

/** Firma que espera Better Auth (`password.verify`). Nunca lanza: hash inválido => false. */
export async function verifyPassword({
  hash: stored,
  password,
}: {
  hash: string
  password: string
}): Promise<boolean> {
  if (!stored.startsWith('$argon2') || password.length > HARD_MAX_LENGTH) return false
  try {
    return await verify(stored, password.normalize('NFKC'))
  } catch {
    return false
  }
}

let dummyHash: Promise<string> | null = null

/**
 * Verificación contra un hash ficticio con el mismo costo que una real: iguala el tiempo de
 * respuesta cuando no hay contraseña que comprobar (cuenta inexistente, desactivada…).
 */
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hash('contraseña-ficticia-para-igualar-tiempos', OPTIONS)
  await verifyPassword({ hash: await dummyHash, password: password.slice(0, HARD_MAX_LENGTH) })
}
