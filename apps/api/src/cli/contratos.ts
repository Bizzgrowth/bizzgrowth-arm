/**
 * Comprobación de contrato con datos REALES: `node dist/contratos.mjs`, después de cada
 * despliegue y con la API en marcha. SOLO LECTURA. Por cada inmobiliaria activa llama a las
 * lecturas principales del panel y valida la respuesta con el esquema de `packages/contracts`
 * (ver `contratos/verificar.ts`). Salida: «contratos OK (N inmobiliarias, M consultas)» o la
 * lista de fallas (sin datos personales); código de salida 1 si algo falla.
 *
 *   docker compose $C exec -T api node dist/contratos.mjs
 *   node dist/contratos.mjs --inmobiliaria=<uuid>      solo esa inmobiliaria
 */
import pino from 'pino'
import { EnvError, loadEnv } from '../config/env'
import { SecretFileError } from '../config/secret-files'
import { createDb } from '../db/client'
import { createStorageFromEnv } from '../integrations/storage'
import { informe, verificarContratos } from './contratos/verificar'

async function main() {
  const env = loadEnv()
  const solo = process.argv.find((a) => a.startsWith('--inmobiliaria='))?.split('=')[1]
  const app = createDb(env.DATABASE_URL, { max: 2 })
  const admin = createDb(env.DATABASE_ADMIN_URL, { max: 1 })
  const log = pino({ level: 'silent' })
  try {
    const r = await verificarContratos({
      appDb: app.db,
      adminDb: admin.db,
      storage: createStorageFromEnv(env, log),
      log,
      tenantIds: solo ? [solo] : undefined,
    })
    console.log(informe(r))
    if (r.fallos.length > 0) process.exitCode = 1
  } finally {
    await Promise.all([app.close(), admin.close()])
  }
}

main().catch((err: unknown) => {
  const msg =
    err instanceof EnvError || err instanceof SecretFileError
      ? err.message
      : `${(err as { name?: string }).name ?? 'Error'}`
  console.error(`[contratos] no se pudo comprobar: ${msg}`)
  process.exitCode = 1
})
