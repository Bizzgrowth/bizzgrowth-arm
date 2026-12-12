import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import {
  checkPasswordRules,
  PASSWORD_ISSUE_MESSAGES,
  type PasswordContext,
  type PasswordIssue,
  passwordVariants,
} from '@inmobiliaria/contracts'
import type { Logger } from '../lib/logger'

/**
 * Política de contraseñas del servidor (ASVS 6.2.1–6.2.12): reglas de `@inmobiliaria/contracts`
 * (longitud 12–128, repeticiones, secuencias, datos personales) + lista local de ~96 000
 * contraseñas comunes/filtradas (sin llamadas externas). Se aplica al registrar, restablecer,
 * aceptar una invitación y cambiar la contraseña; nunca al iniciar sesión.
 */

/** Ubicaciones del archivo: código fuente (dev/pruebas) y bundle de producción. */
const CANDIDATES = [
  new URL('./data/common-passwords.txt.gz', import.meta.url),
  new URL('./auth-data/common-passwords.txt.gz', import.meta.url),
]

/** Respaldo mínimo si el archivo no está (se avisa en el log). */
const FALLBACK = [
  'password',
  'contraseña',
  'contrasena',
  'qwerty',
  'iloveyou',
  'admin',
  'administrador',
  'welcome',
  'bienvenido',
  'colombia',
  'medellin',
  'bogota',
  'teamo',
  'superman',
  'dragon',
  'monkey',
  'letmein',
  'football',
  'futbol',
]

let cached: Set<string> | null = null

export function loadCommonPasswords(log?: Logger): Set<string> {
  if (cached) return cached
  for (const url of CANDIDATES) {
    const file = fileURLToPath(url)
    if (!existsSync(file)) continue
    const text = gunzipSync(readFileSync(file)).toString('utf8')
    cached = new Set(text.split('\n').filter(Boolean))
    return cached
  }
  log?.error('lista de contraseñas comunes no encontrada: se usa un respaldo mínimo')
  cached = new Set(FALLBACK)
  return cached
}

export type PasswordCheck = { ok: true } | { ok: false; issue: PasswordIssue; message: string }

/** Evalúa una contraseña NUEVA. `ctx` = datos del usuario que no deben formar la clave. */
export function checkNewPassword(password: string, ctx: PasswordContext = {}): PasswordCheck {
  const issue = checkPasswordRules(password, ctx)
  if (issue) return { ok: false, issue, message: PASSWORD_ISSUE_MESSAGES[issue] }
  const list = loadCommonPasswords()
  if (passwordVariants(password).some((v) => v.length >= 4 && list.has(v))) {
    return { ok: false, issue: 'common', message: PASSWORD_ISSUE_MESSAGES.common }
  }
  return { ok: true }
}

/** Código de error para la respuesta (`PASSWORD_COMPROMISED` o `PASSWORD_TOO_WEAK`). */
export function passwordErrorCode(
  issue: PasswordIssue,
): 'PASSWORD_COMPROMISED' | 'PASSWORD_TOO_WEAK' {
  return issue === 'common' ? 'PASSWORD_COMPROMISED' : 'PASSWORD_TOO_WEAK'
}
