import { readFileSync } from 'node:fs'

/*
 * Secretos desde archivos (docs/seguridad/SECRETOS.md): patrón estándar `NOMBRE_FILE=/run/secrets/x`.
 * Con `X_FILE` se lee el archivo (sin el salto de línea final) y GANA sobre `X`; sin él se usa `X`
 * como siempre (desarrollo, pruebas y E2E). Con Docker Compose el valor ya no aparece en
 * `docker inspect` (solo la ruta del archivo).
 */

/** Variables que se pueden dar como `_FILE` (lista cerrada: se documenta en VARIABLES.md). */
export const SECRET_ENV_NAMES: readonly string[] = [
  // Bases de datos (la URL completa lleva la contraseña del rol).
  'DATABASE_URL',
  'DATABASE_ADMIN_URL',
  'DATABASE_MEDIA_URL',
  'DATABASE_OWNER_URL',
  'DATABASE_SUPERUSER_URL',
  'REDIS_URL',
  // Auth, cifrado y firmas.
  'BETTER_AUTH_SECRET',
  'BETTER_AUTH_SECRET_PREVIOUS',
  'APP_ENCRYPTION_KEY',
  'APP_ENCRYPTION_KEY_PREVIOUS',
  'MEDIA_URL_SECRET',
  // Servicio a servicio.
  'AI_INTERNAL_TOKEN',
  'API_SERVICE_KEY',
  'EVOLUTION_API_KEY',
  // Integraciones globales opcionales.
  'SMTP_PASS',
  'META_APP_SECRET',
  'INSTAGRAM_APP_SECRET',
  'META_WEBHOOK_VERIFY_TOKEN',
  'CAPTCHA_SECRET_KEY',
  'GOOGLE_API_KEY',
  'OPENAI_API_KEY',
  'DEEPSEEK_API_KEY',
  'ANTHROPIC_API_KEY',
  'TWILIO_AUTH_TOKEN',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'WASI_TOKEN',
  'NOTION_TOKEN',
]

export class SecretFileError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Secretos en archivo inválidos:\n - ${issues.join('\n - ')}`)
    this.name = 'SecretFileError'
  }
}

/**
 * Devuelve una copia de `source` donde cada `X_FILE` (de la lista) sustituye a `X` por el
 * contenido del archivo. Un archivo ilegible lanza un error que nombra la variable y la ruta,
 * nunca el valor. `X_FILE` vacío se ignora.
 */
export function resolveSecretFiles(
  source: Record<string, string | undefined> = process.env,
  names: readonly string[] = SECRET_ENV_NAMES,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...source }
  const issues: string[] = []
  for (const name of names) {
    const path = source[`${name}_FILE`]
    if (!path) continue
    try {
      out[name] = readFileSync(path, 'utf8').replace(/\r?\n$/, '')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? 'error'
      issues.push(`${name}_FILE: no se pudo leer el archivo ${path} (${code})`)
    }
  }
  if (issues.length) throw new SecretFileError(issues)
  return out
}
