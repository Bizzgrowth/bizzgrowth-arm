import { describe, expect, it } from 'vitest'
import { createCipher, DecryptError } from '../../src/lib/crypto'

const KEY = 'k'.repeat(40)
const OLD = 'o'.repeat(40)

describe('crypto (AES-256-GCM versionado)', () => {
  it('cifra y descifra con formato v1.<kid>.<iv>.<ct>.<tag>', () => {
    const c = createCipher(KEY)
    const enc = c.encrypt('token-secreto')
    expect(enc.split('.')).toHaveLength(5)
    expect(enc.startsWith('v1.')).toBe(true)
    expect(enc).not.toContain('token-secreto')
    expect(c.decrypt(enc)).toBe('token-secreto')
  })

  it('IV aleatorio: mismo texto → cifrados distintos', () => {
    const c = createCipher(KEY)
    expect(c.encrypt('x')).not.toBe(c.encrypt('x'))
  })

  it('JSON y AAD: otro contexto no descifra', () => {
    const c = createCipher(KEY)
    const enc = c.encryptJson({ accessToken: 'abc' }, 'tenant-a:whatsapp')
    expect(c.decryptJson(enc, 'tenant-a:whatsapp')).toEqual({ accessToken: 'abc' })
    expect(() => c.decryptJson(enc, 'tenant-b:whatsapp')).toThrow(DecryptError)
  })

  it('detecta manipulación', () => {
    const c = createCipher(KEY)
    const parts = createCipher(KEY).encrypt('dato').split('.')
    parts[3] = Buffer.from('otro dato').toString('base64url')
    expect(() => c.decrypt(parts.join('.'))).toThrow(DecryptError)
    expect(() => c.decrypt('basura')).toThrow(DecryptError)
  })

  it('rotación: la clave anterior sigue descifrando y se marca para re-cifrar', () => {
    const viejo = createCipher(OLD).encrypt('legado')
    const rotado = createCipher(KEY, [OLD])
    expect(rotado.decrypt(viejo)).toBe('legado')
    expect(rotado.needsReencrypt(viejo)).toBe(true)
    expect(rotado.needsReencrypt(rotado.encrypt('nuevo'))).toBe(false)
    expect(() => createCipher(KEY).decrypt(viejo)).toThrow(/Clave de cifrado desconocida/)
  })

  it('rechaza claves cortas', () => {
    expect(() => createCipher('corta')).toThrow()
  })
})
