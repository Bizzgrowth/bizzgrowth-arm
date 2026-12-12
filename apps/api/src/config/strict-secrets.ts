import { createHash } from 'node:crypto'

/*
 * SEC-33: reglas de producción para los secretos,
 * detrás de `STRICT_SECRETS=true` (APAGADO por defecto). Con la variable encendida la API NO
 * arranca si:
 *  - el limitador está apagado (`RATE_LIMIT_ENABLED=false`);
 *  - un secreto del núcleo es corto o trivial (< 32 caracteres o < 12 caracteres distintos);
 *  - dos secretos (o dos contraseñas de la base) son iguales;
 *  - un secreto o contraseña está en `RETIRED_SECRET_HASHES` (SHA-256 de valores retirados,
 *    p. ej. los de desarrollo tras la rotación: así no pueden volver por error).
 * Se enciende DESPUÉS de rotar los secretos de desarrollo: mientras tanto el servidor usa los de
 * desarrollo y con la variable encendida la API dejaría de arrancar.
 * Los mensajes nombran la variable, nunca el valor.
 */

export interface StrictSecretsInput {
  RATE_LIMIT_ENABLED: boolean
  BETTER_AUTH_SECRET: string
  APP_ENCRYPTION_KEY: string
  AI_INTERNAL_TOKEN: string
  API_SERVICE_KEY?: string | undefined
  MEDIA_URL_SECRET?: string | undefined
  DATABASE_URL: string
  DATABASE_ADMIN_URL: string
  /** si hay Redis, su contraseña cuenta como la de una base (larga y distinta). */
  REDIS_URL?: string | undefined
  RETIRED_SECRET_HASHES: string[]
}

/** Longitud y variedad mínimas de un secreto en modo estricto. */
export const STRICT_MIN_LENGTH = 32
export const STRICT_MIN_DISTINCT = 12
/** Las contraseñas de la base: 16 bastan (el rotador genera 64 hex). */
export const STRICT_DB_MIN_LENGTH = 16

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')

function dbPassword(url: string): string | null {
  try {
    const p = new URL(url).password
    return p ? decodeURIComponent(p) : null
  } catch {
    return null
  }
}

/** Lista de problemas (vacía = cumple). Solo se evalúa con STRICT_SECRETS=true. */
export function strictSecretIssues(env: StrictSecretsInput): string[] {
  const issues: string[] = []
  if (!env.RATE_LIMIT_ENABLED) {
    issues.push('RATE_LIMIT_ENABLED: el limitador no se puede apagar con STRICT_SECRETS=true')
  }
  const secrets: [string, string][] = [
    ['BETTER_AUTH_SECRET', env.BETTER_AUTH_SECRET],
    ['APP_ENCRYPTION_KEY', env.APP_ENCRYPTION_KEY],
    ['AI_INTERNAL_TOKEN', env.AI_INTERNAL_TOKEN],
  ]
  if (env.API_SERVICE_KEY) secrets.push(['API_SERVICE_KEY', env.API_SERVICE_KEY])
  if (env.MEDIA_URL_SECRET) secrets.push(['MEDIA_URL_SECRET', env.MEDIA_URL_SECRET])
  for (const [name, value] of secrets) {
    if (value.length < STRICT_MIN_LENGTH || new Set(value).size < STRICT_MIN_DISTINCT) {
      issues.push(
        `${name}: secreto débil (mínimo ${STRICT_MIN_LENGTH} caracteres y ${STRICT_MIN_DISTINCT} distintos; genera uno con openssl rand -hex 32)`,
      )
    }
  }
  const all: [string, string][] = [...secrets]
  for (const [name, url] of [
    ['DATABASE_URL', env.DATABASE_URL],
    ['DATABASE_ADMIN_URL', env.DATABASE_ADMIN_URL],
  ] as const) {
    const pass = dbPassword(url)
    if (!pass || pass.length < STRICT_DB_MIN_LENGTH) {
      issues.push(`${name}: contraseña ausente o de menos de ${STRICT_DB_MIN_LENGTH} caracteres`)
    }
    if (pass) all.push([`${name} (contraseña)`, pass])
  }
  if (env.REDIS_URL) {
    const pass = dbPassword(env.REDIS_URL)
    if (!pass || pass.length < STRICT_DB_MIN_LENGTH) {
      issues.push(`REDIS_URL: contraseña ausente o de menos de ${STRICT_DB_MIN_LENGTH} caracteres`)
    }
    if (pass) all.push(['REDIS_URL (contraseña)', pass])
  }
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const [a, va] = all[i] ?? ['', '']
      const [b, vb] = all[j] ?? ['', '']
      if (va === vb) issues.push(`${a} y ${b}: no pueden tener el mismo valor`)
    }
  }
  const retired = new Set(env.RETIRED_SECRET_HASHES.map((h) => h.toLowerCase()))
  if (retired.size) {
    for (const [name, value] of all) {
      if (retired.has(sha256(value))) {
        issues.push(`${name}: es un valor retirado (RETIRED_SECRET_HASHES); rota este secreto`)
      }
    }
  }
  return issues
}
