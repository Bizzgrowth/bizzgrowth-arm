import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Cifrado simétrico de secretos guardados en BD (credenciales de WhatsApp, integraciones).
 * AES-256-GCM con clave derivada por HKDF-SHA256 de `APP_ENCRYPTION_KEY`.
 *
 * Formato versionado (texto, apto para columnas TEXT):
 *   v1.<kid>.<iv>.<ciphertext>.<tag>     (base64url; iv 12 bytes, tag 16 bytes)
 * `kid` = 8 hex del SHA-256 de la clave derivada: permite ROTAR la clave. Para rotar:
 * poner la nueva en APP_ENCRYPTION_KEY y la anterior en APP_ENCRYPTION_KEY_PREVIOUS; los
 * datos viejos se siguen leyendo y `needsReencrypt()` indica cuáles volver a cifrar.
 *
 * `aad` (datos asociados, opcional pero recomendado) liga el texto cifrado a su contexto,
 * p. ej. `${tenantId}:whatsapp:${channelId}`: copiarlo a otra fila hace fallar el descifrado.
 */

const VERSION = 'v1'
const IV_BYTES = 12
const TAG_BYTES = 16

export class DecryptError extends Error {
  constructor(message = 'No se pudo descifrar el dato') {
    super(message)
    this.name = 'DecryptError'
  }
}

interface DerivedKey {
  kid: string
  key: Buffer
}

function deriveKey(secret: string): DerivedKey {
  if (secret.length < 32) throw new Error('APP_ENCRYPTION_KEY debe tener al menos 32 caracteres')
  const key = Buffer.from(
    hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'inmobiliaria-v2', 'app-encryption:v1', 32),
  )
  const kid = createHash('sha256').update(key).digest('hex').slice(0, 8)
  return { kid, key }
}

export interface Cipher {
  encrypt(plaintext: string, aad?: string): string
  decrypt(ciphertext: string, aad?: string): string
  encryptJson(value: unknown, aad?: string): string
  decryptJson<T = unknown>(ciphertext: string, aad?: string): T
  /** El dato fue cifrado con una clave anterior (conviene volver a cifrarlo). */
  needsReencrypt(ciphertext: string): boolean
}

export function createCipher(currentSecret: string, previousSecrets: string[] = []): Cipher {
  const current = deriveKey(currentSecret)
  const keys = new Map<string, Buffer>([[current.kid, current.key]])
  for (const s of previousSecrets) {
    const k = deriveKey(s)
    if (!keys.has(k.kid)) keys.set(k.kid, k.key)
  }

  const encrypt = (plaintext: string, aad?: string): string => {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', current.key, iv, { authTagLength: TAG_BYTES })
    if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'))
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return [
      VERSION,
      current.kid,
      iv.toString('base64url'),
      ct.toString('base64url'),
      tag.toString('base64url'),
    ].join('.')
  }

  const decrypt = (payload: string, aad?: string): string => {
    const parts = payload.split('.')
    if (parts.length !== 5 || parts[0] !== VERSION)
      throw new DecryptError('Formato de cifrado no soportado')
    const [, kid, ivB64, ctB64, tagB64] = parts as [string, string, string, string, string]
    const key = keys.get(kid)
    if (!key)
      throw new DecryptError('Clave de cifrado desconocida (¿falta APP_ENCRYPTION_KEY_PREVIOUS?)')
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'), {
        authTagLength: TAG_BYTES,
      })
      if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'))
      decipher.setAuthTag(Buffer.from(tagB64, 'base64url'))
      return Buffer.concat([
        decipher.update(Buffer.from(ctB64, 'base64url')),
        decipher.final(),
      ]).toString('utf8')
    } catch {
      throw new DecryptError()
    }
  }

  return {
    encrypt,
    decrypt,
    encryptJson: (value, aad) => encrypt(JSON.stringify(value), aad),
    decryptJson: <T>(payload: string, aad?: string) => JSON.parse(decrypt(payload, aad)) as T,
    needsReencrypt: (payload) => payload.split('.')[1] !== current.kid,
  }
}
