import { describe, expect, it } from 'vitest'
import { passwordSchema } from '../src/auth'
import {
  checkPasswordRules,
  estimatePasswordStrength,
  PASSWORD_MAX_LENGTH,
  passwordLength,
  passwordVariants,
} from '../src/password-policy'

describe('política de contraseñas (ASVS V6.2)', () => {
  it('exige 12 caracteres como mínimo, sin reglas de composición', () => {
    expect(checkPasswordRules('Corta1!')).toBe('too_short')
    // Solo minúsculas y espacios: válida si es larga (frase de paso).
    expect(checkPasswordRules('faro verde en la montaña')).toBeNull()
    expect(passwordSchema.safeParse('faro verde en la montaña').success).toBe(true)
    expect(passwordSchema.safeParse('Abcdef1').success).toBe(false)
  })

  it('cuenta puntos de código Unicode, permite emojis y espacios y limita a 128', () => {
    expect(passwordLength('🔑🔑🔑🔑🔑🔑')).toBe(6)
    expect(checkPasswordRules('mi llave 🔑 del río Cauca')).toBeNull()
    expect(checkPasswordRules('x'.repeat(PASSWORD_MAX_LENGTH + 1))).toBe('too_long')
    expect(checkPasswordRules('            ')).toBe('blank')
  })

  it('rechaza repeticiones y secuencias', () => {
    expect(checkPasswordRules('aaaaaaaaaaaa')).toBe('repetitive')
    expect(checkPasswordRules('abcabcabcabc')).toBe('repetitive')
    expect(checkPasswordRules('casaazulcasaazul')).toBe('repetitive')
    expect(checkPasswordRules('123456789012')).toBe('sequence')
    expect(checkPasswordRules('qwertyuiopas')).toBe('sequence')
    expect(checkPasswordRules('ZYXWVUTSRQPO')).toBe('sequence')
  })

  it('rechaza contraseñas basadas en datos del usuario o del servicio', () => {
    const ctx = { email: 'juan.perez@sol.co', name: 'Juan Pérez', tenantName: 'Inmobiliaria Sol' }
    expect(checkPasswordRules('JuanPerez2024!', ctx)).toBe('personal')
    expect(checkPasswordRules('Inmobiliaria#2026', ctx)).toBe('personal')
    expect(checkPasswordRules('BizzgrowthARM-2026', {})).toBe('personal')
    // Contiene el nombre, pero el resto es largo: se acepta.
    expect(checkPasswordRules('juan camina por el parque de noche', ctx)).toBeNull()
  })

  it('genera las variantes que se buscan en la lista de comunes', () => {
    expect(passwordVariants('P@ssw0rd2024!')).toEqual(expect.arrayContaining(['password']))
    expect(passwordVariants('Superman12345')).toEqual(expect.arrayContaining(['superman']))
  })

  it('el medidor sube con longitud y variedad', () => {
    expect(estimatePasswordStrength('')).toBe(0)
    expect(estimatePasswordStrength('Corta1!')).toBe(0)
    expect(estimatePasswordStrength('Abcdefghij1')).toBe(1)
    expect(estimatePasswordStrength('123456789012')).toBe(1)
    expect(estimatePasswordStrength('faro verde en la montaña')).toBe(4)
    expect(estimatePasswordStrength('Tq7#xP2m!Lw9')).toBe(4)
  })
})
