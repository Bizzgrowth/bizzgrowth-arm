/**
 * CLI de migraciones: `npm run db:migrate` (workspace apps/api) o, en producción,
 * `node dist/migrate.mjs` (servicio one-shot `migrate` de Docker Compose).
 * 1) bootstrap como superusuario (si DATABASE_SUPERUSER_URL está definida),
 * 2) migraciones Drizzle como inmo_owner (DATABASE_OWNER_URL). Idempotente.
 */
import { z } from 'zod'
import { resolveSecretFiles } from '../config/secret-files'
import { runMigrations } from './migrator'

const optional = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional())

const envSchema = z.object({
  DATABASE_OWNER_URL: z.string().min(1, 'obligatoria'),
  DATABASE_URL: optional,
  DATABASE_ADMIN_URL: optional,
  /** app_media (servicio de multimedia): si falta, el rol queda sin contraseña (NOLOGIN). */
  DATABASE_MEDIA_URL: optional,
  DATABASE_SUPERUSER_URL: optional,
  MIGRATIONS_DIR: optional,
})

async function main() {
  const parsed = envSchema.safeParse(resolveSecretFiles())
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
    throw new Error(`Variables de entorno inválidas:\n - ${issues.join('\n - ')}`)
  }
  const env = parsed.data
  await runMigrations({
    ownerUrl: env.DATABASE_OWNER_URL,
    appUrl: env.DATABASE_URL,
    adminUrl: env.DATABASE_ADMIN_URL,
    mediaUrl: env.DATABASE_MEDIA_URL,
    superuserUrl: env.DATABASE_SUPERUSER_URL,
    migrationsFolder: env.MIGRATIONS_DIR,
    log: (msg) => console.log(`[migrate] ${msg}`),
  })
  console.log('[migrate] listo')
}

/** Mensaje del error y de sus causas (Drizzle envuelve el error de PostgreSQL). */
function describe(err: unknown): string {
  const parts: string[] = []
  let current: unknown = err
  while (current instanceof Error && parts.length < 5) {
    parts.push(current.message.split('\n')[0] ?? current.message)
    current = current.cause
  }
  return parts.length > 0 ? parts.join(' <- ') : String(err)
}

main().catch((err: unknown) => {
  console.error(`[migrate] error: ${describe(err)}`)
  process.exit(1)
})
