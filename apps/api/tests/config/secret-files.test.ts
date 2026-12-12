import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EnvError, loadEnv } from '../../src/config/env'
import {
  resolveSecretFiles,
  SECRET_ENV_NAMES,
  SecretFileError,
} from '../../src/config/secret-files'
import { loadMediaEnv } from '../../src/media-worker/env'
import { testEnv } from '../../src/test-env'

const dir = mkdtempSync(join(tmpdir(), 'secretos-'))
function archivo(nombre: string, contenido: string): string {
  const ruta = join(dir, nombre)
  writeFileSync(ruta, contenido)
  return ruta
}

describe('secretos desde archivos (NOMBRE_FILE)', () => {
  it('con X_FILE lee el archivo sin el salto de línea final', () => {
    const ruta = archivo('auth', `${'a'.repeat(40)}\n`)
    const env = loadEnv({
      ...testEnv,
      BETTER_AUTH_SECRET: undefined,
      BETTER_AUTH_SECRET_FILE: ruta,
    })
    expect(env.BETTER_AUTH_SECRET).toBe('a'.repeat(40))
  })

  it('quita solo un salto final (también CRLF) y conserva el resto', () => {
    expect(resolveSecretFiles({ SMTP_PASS_FILE: archivo('s1', 'x y\r\n') }).SMTP_PASS).toBe('x y')
    expect(resolveSecretFiles({ SMTP_PASS_FILE: archivo('s2', 'x\n\n') }).SMTP_PASS).toBe('x\n')
  })

  it('con X y X_FILE a la vez gana el archivo', () => {
    const ruta = archivo('cifrado', 'b'.repeat(40))
    const env = loadEnv({
      ...testEnv,
      APP_ENCRYPTION_KEY: 'c'.repeat(40),
      APP_ENCRYPTION_KEY_FILE: ruta,
    })
    expect(env.APP_ENCRYPTION_KEY).toBe('b'.repeat(40))
  })

  it('sin X_FILE usa X como siempre (desarrollo, pruebas, E2E)', () => {
    expect(loadEnv(testEnv).BETTER_AUTH_SECRET).toBe(testEnv.BETTER_AUTH_SECRET)
  })

  it('X_FILE vacío se ignora', () => {
    expect(resolveSecretFiles({ SMTP_PASS: 'p', SMTP_PASS_FILE: '' }).SMTP_PASS).toBe('p')
  })

  it('un archivo inexistente falla con la variable y la ruta, sin mostrar valores', () => {
    const faltante = join(dir, 'no-existe')
    const env = { ...testEnv, BETTER_AUTH_SECRET_FILE: faltante }
    expect(() => loadEnv(env)).toThrow(SecretFileError)
    try {
      loadEnv(env)
    } catch (err) {
      const msg = (err as Error).message
      expect(msg).toContain('BETTER_AUTH_SECRET_FILE')
      expect(msg).toContain(faltante)
      expect(msg).not.toContain(testEnv.BETTER_AUTH_SECRET)
    }
  })

  it('el servicio media también lee DATABASE_MEDIA_URL_FILE', () => {
    const ruta = archivo('media', 'postgres://app_media:x@db:5432/inmobiliaria\n')
    const env = loadMediaEnv({ DATABASE_MEDIA_URL_FILE: ruta })
    expect(env.DATABASE_MEDIA_URL).toBe('postgres://app_media:x@db:5432/inmobiliaria')
  })

  it('un valor de archivo inválido falla en el esquema (secreto corto)', () => {
    const ruta = archivo('corto', 'corto')
    expect(() => loadEnv({ ...testEnv, BETTER_AUTH_SECRET_FILE: ruta })).toThrow(EnvError)
  })

  it('la lista no repite nombres', () => {
    expect(new Set(SECRET_ENV_NAMES).size).toBe(SECRET_ENV_NAMES.length)
  })
})
