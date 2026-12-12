import { CONSTANT_NAMES, type Constants } from './config/constants'
import { type Env, loadEnv } from './config/env'

export const testEnv = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  DATABASE_ADMIN_URL: 'postgres://a:p@localhost:5432/db',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  APP_ENCRYPTION_KEY: 'y'.repeat(32),
  PUBLIC_APP_URL: 'http://localhost:5180',
  API_PUBLIC_URL: 'http://localhost:5180/api',
  AI_SERVICE_URL: 'http://ai:4200',
  AI_INTERNAL_TOKEN: 'z'.repeat(20),
  NODE_ENV: 'test',
  // Las pruebas de otros módulos registran inmobiliarias y siguen con la sesión abierta; el flujo
  // con confirmación de correo se prueba en src/auth/*.int.test.ts (lo activa explícitamente).
  AUTH_REQUIRE_EMAIL_VERIFICATION: 'false',
  // El registro público está apagado en producción (404 genérico); las pruebas lo usan para
  // crear inmobiliarias aisladas (`registerTenant` de test/int-app.ts). Su 404 se prueba en
  // tests/auth/auth.int.test.ts con la variable en false.
  AUTH_PUBLIC_REGISTRATION: 'true',
}

/** Constantes (config/constants.ts) que las pruebas cambian por defecto. */
export const testConstants: Partial<Constants> = {
  // Aviso de privacidad del asistente: las pruebas del pipeline cuentan los mensajes
  // enviados; el aviso se prueba en tests/modules/messaging/privacy-notice.int.test.ts.
  BOT_PRIVACY_NOTICE: false,
  // las pruebas cambian datos y vuelven a pedir las estadísticas: sin caché (la caché se
  // prueba en tests/lib/ttl-cache.test.ts).
  DASHBOARD_STATS_CACHE_SECONDS: 0,
  PUBLIC_FACETS_CACHE_SECONDS: 0,
  // micro-caché de las respuestas públicas (se prueba en
  // tests/modules/public/response-cache.test.ts).
  PUBLIC_RESPONSE_CACHE_SECONDS: 0,
}

/**
 * Entorno de prueba: `testEnv` + variables (`env`, texto como en un `.env`) y `testConstants` +
 * constantes (`constants`, con su tipo). Falla si una "variable" es en realidad una constante:
 * el esquema la ignoraría en silencio y la prueba perdería su intención.
 */
export function loadTestEnv(
  env: Record<string, string> = {},
  constants: Partial<Constants> = {},
): Env {
  const misplaced = Object.keys(env).filter((k) => CONSTANT_NAMES.has(k))
  if (misplaced.length) {
    throw new Error(`Son constantes (config/constants.ts), pásalas en \`constants\`: ${misplaced}`)
  }
  return loadEnv({ ...testEnv, ...env }, { ...testConstants, ...constants })
}
