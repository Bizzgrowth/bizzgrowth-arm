import type { ApiError } from './api'

/*
 * Utilidades sin dependencias (sin Zod) para clientes que no quieren cargar Zod en su ruta
 * crítica. Se exponen también como `@inmobiliaria/contracts/guards`.
 */

/** Comprobación ligera del sobre de error; equivale a `apiErrorSchema.safeParse(v).success`. */
export function isApiErrorBody(value: unknown): value is ApiError {
  if (typeof value !== 'object' || value === null) return false
  const v = value as { success?: unknown; error?: unknown }
  if (v.success !== false || typeof v.error !== 'object' || v.error === null) return false
  const e = v.error as { code?: unknown; message?: unknown }
  return typeof e.code === 'string' && typeof e.message === 'string'
}
