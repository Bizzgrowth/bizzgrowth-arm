import { describe, expect, it } from 'vitest'
import { burnPasswordCheck, hashPassword, verifyPassword } from '../../src/lib/password'

describe('password (argon2id)', () => {
  it('genera hashes argon2id con sal distinta y los verifica', async () => {
    const a = await hashPassword('Clave-Segura-123')
    const b = await hashPassword('Clave-Segura-123')
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect(a).not.toBe(b)
    expect(await verifyPassword({ hash: a, password: 'Clave-Segura-123' })).toBe(true)
    expect(await verifyPassword({ hash: a, password: 'otra' })).toBe(false)
  })

  it('no lanza con hashes inválidos; solo rechaza entradas gigantes (la política va aparte)', async () => {
    expect(await verifyPassword({ hash: 'texto-plano', password: 'x' })).toBe(false)
    expect(await verifyPassword({ hash: '$argon2id$roto', password: 'x' })).toBe(false)
    // Better Auth hashea lo que escriba quien prueba un correo inexistente: nunca debe fallar.
    expect(await hashPassword('corta')).toMatch(/^\$argon2id\$/)
    await expect(hashPassword('x'.repeat(2000))).rejects.toBeInstanceOf(RangeError)
    await expect(burnPasswordCheck('cualquier cosa')).resolves.toBeUndefined()
  })

  it('normaliza Unicode (NFKC): la misma clave compuesta o descompuesta', async () => {
    const composed = 'contrase\u00f1a del r\u00edo'
    const decomposed = 'contrasen\u0303a del ri\u0301o'
    const h = await hashPassword(composed)
    expect(await verifyPassword({ hash: h, password: decomposed })).toBe(true)
  })
})
