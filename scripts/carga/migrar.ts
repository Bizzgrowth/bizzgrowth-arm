/**
 * Aplica las migraciones pendientes a la base de carga YA llena (sin regenerarla), con el mismo
 * migrador que producción (bootstrap + migraciones). Sirve para medir cuánto tarda una migración
 * sobre una base con volumen y para medir el "después".
 *
 *   npx tsx scripts/carga/migrar.ts
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runMigrations } from '../../apps/api/src/db/migrator'
import { conUrlDe, nombreBase } from './entorno'

const aqui = dirname(fileURLToPath(import.meta.url))

async function main() {
  const apiEnv = join(aqui, '../../apps/api/.env')
  if (existsSync(apiEnv)) process.loadEnvFile(apiEnv)
  const base = nombreBase()
  const inicio = performance.now()
  await runMigrations({
    ownerUrl: conUrlDe('DATABASE_OWNER_URL', base),
    appUrl: conUrlDe('DATABASE_URL', base),
    adminUrl: conUrlDe('DATABASE_ADMIN_URL', base),
    superuserUrl: conUrlDe('DATABASE_SUPERUSER_URL', base),
    log: (m) => console.log(`[migrar] ${m}`),
  })
  console.log(`[migrar] ${base} al día en ${((performance.now() - inicio) / 1000).toFixed(1)} s`)
}

main().catch((err: unknown) => {
  console.error('[migrar] error:', err instanceof Error ? err.message : err)
  process.exit(1)
})
