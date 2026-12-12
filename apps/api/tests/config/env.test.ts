import { describe, expect, it } from 'vitest'
import {
  activePreviousAuthSecrets,
  EnvError,
  integrationStatus,
  loadEnv,
  retiredEnvKeys,
} from '../../src/config/env'
import { loadTestEnv, testEnv } from '../../src/test-env'

describe('validación de entorno', () => {
  it('acepta el núcleo y aplica valores por defecto', () => {
    const env = loadEnv(testEnv)
    expect(env.PORT).toBe(4100)
    expect(env.STORAGE_DRIVER).toBe('local')
    expect(Object.values(integrationStatus(env)).every((v) => v === false)).toBe(true)
  })

  it('trata cadenas vacías opcionales como no configuradas', () => {
    const env = loadEnv({ ...testEnv, GOOGLE_API_KEY: '', SMTP_PORT: '' })
    expect(env.GOOGLE_API_KEY).toBeUndefined()
    expect(env.SMTP_PORT).toBeUndefined()
  })

  it('las perillas internas son constantes: el entorno no las cambia y se avisa al traerlas', () => {
    const old = { ...testEnv, RATE_LIMIT_MAX: '5', BUILD_SHA: 'abc', BETTER_AUTH_URL: 'http://x' }
    expect(loadEnv(old).RATE_LIMIT_MAX).toBe(120)
    expect(loadEnv(testEnv, { RATE_LIMIT_MAX: 5 }).RATE_LIMIT_MAX).toBe(5)
    expect(retiredEnvKeys(old)).toEqual(['BETTER_AUTH_URL', 'BUILD_SHA', 'RATE_LIMIT_MAX'])
    expect(retiredEnvKeys(testEnv)).toEqual([])
  })

  it('los helpers de prueba no dejan pasar una constante como variable', () => {
    expect(() => loadTestEnv({ RATE_LIMIT_MAX: '5' })).toThrow(/constantes/)
    expect(loadTestEnv({}, { RATE_LIMIT_MAX: 5 }).RATE_LIMIT_MAX).toBe(5)
  })

  it('falla listando las variables obligatorias ausentes o débiles', () => {
    const { DATABASE_URL: _omit, ...rest } = testEnv
    try {
      loadEnv({ ...rest, BETTER_AUTH_SECRET: 'corto' })
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError)
      const msg = (err as EnvError).message
      expect(msg).toContain('DATABASE_URL')
      expect(msg).toContain('BETTER_AUTH_SECRET')
    }
  })

  it('BETTER_AUTH_SECRET_PREVIOUS exige fin de ventana, corto, y pasado se ignora', () => {
    const OLD = 'o'.repeat(40)
    expect(() => loadEnv({ ...testEnv, BETTER_AUTH_SECRET_PREVIOUS: OLD })).toThrow(
      /BETTER_AUTH_SECRET_PREVIOUS_UNTIL/,
    )
    const far = new Date(Date.now() + 40 * 86_400_000).toISOString()
    expect(() =>
      loadEnv({
        ...testEnv,
        BETTER_AUTH_SECRET_PREVIOUS: OLD,
        BETTER_AUTH_SECRET_PREVIOUS_UNTIL: far,
      }),
    ).toThrow(/30 días/)
    const until = new Date(Date.now() + 7 * 86_400_000).toISOString()
    const env = loadEnv({
      ...testEnv,
      BETTER_AUTH_SECRET_PREVIOUS: `${OLD},${testEnv.BETTER_AUTH_SECRET}`,
      BETTER_AUTH_SECRET_PREVIOUS_UNTIL: until,
    })
    // El actual nunca cuenta como "anterior"; después del fin de la ventana no queda ninguno.
    expect(activePreviousAuthSecrets(env, new Date())).toEqual([OLD])
    expect(activePreviousAuthSecrets(env, new Date(Date.parse(until) + 1))).toEqual([])
    expect(activePreviousAuthSecrets(loadEnv(testEnv), new Date())).toEqual([])
  })
})
