import { createAuthClient } from 'better-auth/react'
import { API_BASE } from '@/lib/env'

/**
 * Cliente de Better Auth. La API expone Better Auth en `/api/auth/*`
 * (el proxy de Vite/Caddy quita `/api`, así que en la API vive en `/auth/*`).
 */
export const authClient = createAuthClient({
  baseURL: new URL(`${API_BASE}/auth`, window.location.origin).href,
  fetchOptions: { credentials: 'include' },
})

export interface AuthErrorLike {
  status?: number
  code?: string
  message?: string
}

/**
 * Traduce los códigos de error de autenticación a mensajes en español. Los de bloqueo y
 * política de contraseñas ya vienen redactados en español por la API (incluyen el tiempo de
 * espera o el motivo), así que se muestran tal cual.
 */
export function authErrorMessage(error: AuthErrorLike) {
  switch (error.code) {
    case 'INVALID_EMAIL_OR_PASSWORD':
      return 'Correo o contraseña incorrectos'
    case 'TOO_MANY_ATTEMPTS':
    case 'PASSWORD_COMPROMISED':
    case 'PASSWORD_TOO_WEAK':
    case 'MFA_REQUIRED':
      return error.message || 'No se pudo completar la operación'
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
      return 'Ya existe una cuenta con ese correo'
    case 'INVALID_TOKEN':
      return 'El enlace no es válido o ya expiró. Solicita uno nuevo'
    case 'PASSWORD_TOO_SHORT':
      return 'Usa al menos 12 caracteres'
    case 'PASSWORD_TOO_LONG':
      return 'La contraseña es demasiado larga (máximo 128 caracteres)'
    case 'INVALID_PASSWORD':
      return 'La contraseña no es correcta'
    case 'INVALID_CODE':
      return 'El código no es correcto. Revisa la hora de tu teléfono e inténtalo de nuevo'
    case 'INVALID_BACKUP_CODE':
      return 'El código de recuperación no es válido o ya se usó'
    case 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE':
    case 'INVALID_TWO_FACTOR_COOKIE':
      return 'La verificación expiró. Vuelve a iniciar sesión'
    case 'ACCOUNT_TEMPORARILY_LOCKED':
      return 'Demasiados códigos incorrectos. Espera 15 minutos e inténtalo de nuevo'
  }
  if (error.status === 429) return 'Demasiados intentos. Espera un momento e inténtalo de nuevo'
  if (error.status === 0 || error.status === undefined) return 'No se pudo conectar con el servidor'
  if (error.status >= 500) return 'El servidor no está disponible. Intenta más tarde'
  return 'No se pudo completar la operación'
}

/**
 * POST a un endpoint de autenticación con la respuesta "cruda" de Better Auth (sin el sobre
 * `{ success, data }`). Devuelve `{ data, error }` como el cliente de Better Auth, sin cargarlo.
 */
export async function authPost<T>(
  path: string,
  body: unknown,
): Promise<{ data: T | null; error: AuthErrorLike | null }> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}/auth${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
  } catch {
    return { data: null, error: { status: 0, code: 'NETWORK_ERROR' } }
  }
  const json: unknown = await res.json().catch(() => null)
  if (res.ok) return { data: json as T, error: null }
  const err = (json ?? {}) as { code?: string; message?: string; error?: AuthErrorLike }
  // Rutas propias de la API usan el sobre `{ success: false, error }`.
  const inner = err.error ?? err
  return { data: null, error: { status: res.status, code: inner.code, message: inner.message } }
}
