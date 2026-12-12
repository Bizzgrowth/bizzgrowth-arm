import { createHash, createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { twoFactor } from '../db/schema'
import { withSystem } from '../db/tenant'

/**
 * Códigos de recuperación de la verificación en dos pasos guardados como HMAC-SHA-256
 * (clave BETTER_AUTH_SECRET), nunca en claro ni cifrados de forma reversible (ASVS 6.6.x).
 *
 * Better Auth guarda los códigos como un JSON de cadenas y comprueba con `includes(código)`.
 * Con `storeBackupCodes: { encrypt, decrypt }`:
 *   - `encrypt` recibe el JSON de códigos en claro y devuelve el JSON de sus hashes
 *     (idempotente: lo que ya es hash `h1:` se deja igual, porque al consumir un código
 *     Better Auth vuelve a "cifrar" la lista restante, que ya son hashes).
 *   - `decrypt` devuelve la lista de hashes tal cual.
 *   - Un hook `before` en `/two-factor/verify-backup-code` reemplaza el código que escribe el
 *     usuario por su hash, así `includes` compara hash con hash y el código se consume.
 * Los códigos en claro solo se muestran una vez (al activar o regenerar).
 */
const PREFIX = 'h1:'

export function hashBackupCode(secret: string, code: string): string {
  if (code.startsWith(PREFIX)) return code
  const normalized = code.trim()
  return `${PREFIX}${createHmac('sha256', secret).update(normalized).digest('hex')}`
}

export function backupCodeStorage(secret: string) {
  return {
    encrypt: async (json: string): Promise<string> => {
      const codes = JSON.parse(json) as unknown
      if (!Array.isArray(codes)) throw new Error('Formato de códigos de recuperación inválido')
      return JSON.stringify(codes.map((c) => hashBackupCode(secret, String(c))))
    },
    decrypt: async (stored: string): Promise<string> => stored,
  }
}

/**
 * Rotación de BETTER_AUTH_SECRET (ROTACION.md §5). El HMAC no se puede convertir sin el código
 * en claro, así que tras rotar los códigos guardados con el secreto anterior dejarían de valer.
 * Durante la ventana (`BETTER_AUTH_SECRET_PREVIOUS` hasta `…_UNTIL`), si el código que escribe
 * el usuario coincide con un hash hecho con un secreto anterior, ESE código se re-guarda con el
 * actual justo antes de que Better Auth lo compruebe (y lo consuma). Los demás códigos del
 * usuario siguen con el hash anterior: valen hasta que cierre la ventana o los regenere.
 *
 * Solo toca la fila que contiene ese hash exacto (HMAC-SHA-256: sin colisiones prácticas). Si
 * es de otro usuario, re-guardarlo no cambia nada observable: Better Auth compara contra la
 * fila del usuario del paso 2FA y la respuesta es la misma.
 */
export async function upgradeLegacyBackupCode(
  adminDb: Db,
  currentSecret: string,
  previousSecrets: readonly string[],
  code: string,
): Promise<boolean> {
  if (previousSecrets.length === 0 || code.startsWith(PREFIX) || !code.trim()) return false
  const replacement = JSON.stringify(hashBackupCode(currentSecret, code))
  for (const secret of previousSecrets) {
    const legacy = JSON.stringify(hashBackupCode(secret, code))
    const rows = await withSystem(adminDb, (tx) =>
      tx
        .update(twoFactor)
        .set({ backupCodes: sql`replace(${twoFactor.backupCodes}, ${legacy}, ${replacement})` })
        .where(sql`strpos(${twoFactor.backupCodes}, ${legacy}) > 0`)
        .returning({ id: twoFactor.id }),
    )
    if (rows.length > 0) return true
  }
  return false
}

/** Token de restablecimiento guardado como SHA-256 (`reset-password:h:<hash>`), ASVS 6.4.x. */
const RESET_PREFIX = 'reset-password:'
const HASHED_MARK = 'h:'

export function hashResetToken(token: string): string {
  if (token.startsWith(HASHED_MARK)) return token
  return `${HASHED_MARK}${createHash('sha256').update(token).digest('hex')}`
}

/** Identificador de verificación con el token ya hasheado (solo para reset/invitación). */
export function hashedResetIdentifier(identifier: string): string | null {
  if (!identifier.startsWith(RESET_PREFIX)) return null
  const token = identifier.slice(RESET_PREFIX.length)
  if (token.startsWith(HASHED_MARK)) return identifier
  return `${RESET_PREFIX}${hashResetToken(token)}`
}

export const RESET_IDENTIFIER_PREFIX = RESET_PREFIX
