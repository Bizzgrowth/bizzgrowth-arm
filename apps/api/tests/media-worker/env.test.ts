import { describe, expect, it } from 'vitest'
import { EnvError } from '../../src/config/env'
import { loadMediaEnv } from '../../src/media-worker/env'

// Entorno propio del servicio `media` (SEC-14): sin secretos de la API ni valores de relleno.
const base = {
  DATABASE_MEDIA_URL: 'postgres://app_media:x@db:5432/inmobiliaria',
  STORAGE_LOCAL_PATH: '/data/storage',
}

describe('entorno del servicio media', () => {
  it('arranca solo con la base y el almacenamiento (valores por defecto para el resto)', () => {
    const env = loadMediaEnv(base)
    expect(env.DATABASE_MEDIA_URL).toBe(base.DATABASE_MEDIA_URL)
    expect(env.STORAGE_DRIVER).toBe('local')
    expect(env.STORAGE_PUBLIC_URL).toBe('/media')
    expect(env.MEDIA_WORKER_PORT).toBe(4300)
    expect(env.MEDIA_HEALTH_INTERVAL_MS).toBe(15_000)
    expect(env.MEDIA_VIDEO_PRESET).toBe('faster')
    expect(env.MODERATION_NSFW_REJECT).toBe(0.8)
  })

  it('exige DATABASE_MEDIA_URL (ya no usa la de app_admin)', () => {
    expect(() =>
      loadMediaEnv({ ...base, DATABASE_MEDIA_URL: '', DATABASE_ADMIN_URL: 'postgres://a' }),
    ).toThrow(EnvError)
  })

  it('no deja pasar secretos de la API aunque estén en el entorno', () => {
    const env = loadMediaEnv({
      ...base,
      BETTER_AUTH_SECRET: 'x'.repeat(40),
      APP_ENCRYPTION_KEY: 'y'.repeat(40),
      STRIPE_SECRET_KEY: 'sk_live_x',
      DATABASE_ADMIN_URL: 'postgres://app_admin:x@db/inmobiliaria',
    })
    for (const k of [
      'BETTER_AUTH_SECRET',
      'APP_ENCRYPTION_KEY',
      'STRIPE_SECRET_KEY',
      'DATABASE_ADMIN_URL',
    ]) {
      expect(env, k).not.toHaveProperty(k)
    }
  })

  it('valida las variables con las mismas reglas que la API', () => {
    expect(() => loadMediaEnv({ ...base, STORAGE_DRIVER: 'ftp' })).toThrow(EnvError)
    expect(() => loadMediaEnv({ ...base, LOG_LEVEL: 'mucho' })).toThrow(EnvError)
  })

  it('los ajustes son constantes: el entorno no los cambia, las pruebas sí', () => {
    const env = loadMediaEnv({ ...base, MEDIA_VIDEO_PRESET: 'ultrafast', MEDIA_VIDEO_CRF: '30' })
    expect(env.MEDIA_VIDEO_PRESET).toBe('faster')
    expect(env.MEDIA_VIDEO_CRF).toBe(23)
    expect(loadMediaEnv(base, { MEDIA_VIDEO_CRF: 30 }).MEDIA_VIDEO_CRF).toBe(30)
  })
})
