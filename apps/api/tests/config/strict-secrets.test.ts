import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { EnvError, loadEnv } from '../../src/config/env'
import { testEnv } from '../../src/test-env'

/*
 * SEC-33: STRICT_SECRETS=true (apagado por defecto) impide arrancar con secretos triviales,
 * repetidos o retirados, o con el limitador apagado. Los mensajes nunca llevan el valor.
 */

const hex = () => randomBytes(32).toString('hex')
const strong = () => {
  const user = hex()
  const admin = hex()
  return {
    ...testEnv,
    DATABASE_URL: `postgres://app_user:${user}@db:5432/inmobiliaria`,
    DATABASE_ADMIN_URL: `postgres://app_admin:${admin}@db:5432/inmobiliaria`,
    BETTER_AUTH_SECRET: hex(),
    APP_ENCRYPTION_KEY: hex(),
    AI_INTERNAL_TOKEN: hex(),
    API_SERVICE_KEY: hex(),
    STRICT_SECRETS: 'true',
  }
}

const issuesOf = (source: Record<string, string>) => {
  try {
    loadEnv(source)
    return []
  } catch (err) {
    expect(err).toBeInstanceOf(EnvError)
    return (err as EnvError).issues
  }
}

describe('SEC-33: STRICT_SECRETS', () => {
  it('apagado por defecto: el entorno de pruebas (secretos triviales) sigue arrancando', () => {
    expect(loadEnv(testEnv).STRICT_SECRETS).toBe(false)
    expect(issuesOf({ ...testEnv, STRICT_SECRETS: 'false' })).toEqual([])
  })

  it('con secretos fuertes y distintos arranca', () => {
    expect(issuesOf(strong())).toEqual([])
  })

  it('rechaza secretos triviales, repetidos y el limitador apagado (sin mostrar valores)', () => {
    const base = strong()
    const issues = issuesOf({
      ...base,
      BETTER_AUTH_SECRET: 'x'.repeat(40),
      AI_INTERNAL_TOKEN: base.APP_ENCRYPTION_KEY,
      RATE_LIMIT_ENABLED: 'false',
    })
    expect(issues.some((i) => i.startsWith('BETTER_AUTH_SECRET: secreto débil'))).toBe(true)
    expect(issues).toContain(
      'APP_ENCRYPTION_KEY y AI_INTERNAL_TOKEN: no pueden tener el mismo valor',
    )
    expect(issues.some((i) => i.startsWith('RATE_LIMIT_ENABLED'))).toBe(true)
    expect(issues.join('\n')).not.toContain(base.APP_ENCRYPTION_KEY)
    // El entorno de pruebas tal cual (como los secretos de desarrollo triviales) no pasa.
    expect(issuesOf({ ...testEnv, STRICT_SECRETS: 'true' }).length).toBeGreaterThan(3)
  })

  it('contraseñas de la base: ausentes, cortas o iguales entre sí se rechazan', () => {
    const base = strong()
    const same = hex()
    const issues = issuesOf({
      ...base,
      DATABASE_URL: `postgres://app_user:${same}@db:5432/x`,
      DATABASE_ADMIN_URL: `postgres://app_admin:${same}@db:5432/x`,
    })
    expect(issues).toContain(
      'DATABASE_URL (contraseña) y DATABASE_ADMIN_URL (contraseña): no pueden tener el mismo valor',
    )
    const short = issuesOf({ ...base, DATABASE_URL: 'postgres://app_user:corta@db:5432/x' })
    expect(short.some((i) => i.startsWith('DATABASE_URL: contraseña'))).toBe(true)
  })

  it('REDIS_URL con contraseña corta, ausente o repetida se rechaza; larga y propia arranca', () => {
    const base = strong()
    expect(issuesOf({ ...base, REDIS_URL: `redis://:${hex()}@redis:6379/0` })).toEqual([])
    const missing = issuesOf({ ...base, REDIS_URL: 'redis://redis:6379/0' })
    expect(missing.some((i) => i.startsWith('REDIS_URL: contraseña ausente'))).toBe(true)
    const reused = base.BETTER_AUTH_SECRET
    const repeated = issuesOf({ ...base, REDIS_URL: `redis://:${reused}@redis:6379/0` })
    expect(repeated).toContain(
      'BETTER_AUTH_SECRET y REDIS_URL (contraseña): no pueden tener el mismo valor',
    )
    expect(repeated.join('\n')).not.toContain(reused)
    // Sin STRICT_SECRETS solo se valida la forma de la URL.
    expect(() => loadEnv({ ...testEnv, REDIS_URL: 'http://redis:6379' })).toThrow(EnvError)
  })

  it('RETIRED_SECRET_HASHES: un secreto retirado (p. ej. el de desarrollo) no vuelve', () => {
    const base = strong()
    const h = createHash('sha256').update(base.AI_INTERNAL_TOKEN).digest('hex')
    const issues = issuesOf({ ...base, RETIRED_SECRET_HASHES: `${'0'.repeat(64)},${h}` })
    expect(issues).toEqual([
      'AI_INTERNAL_TOKEN: es un valor retirado (RETIRED_SECRET_HASHES); rota este secreto',
    ])
    // Sin STRICT_SECRETS la lista no se evalúa (no rompe un servidor sin rotar).
    expect(issuesOf({ ...base, STRICT_SECRETS: 'false', RETIRED_SECRET_HASHES: h })).toEqual([])
  })
})
