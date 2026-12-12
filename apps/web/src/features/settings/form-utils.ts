import type { FieldValues, Path, UseFormSetError } from 'react-hook-form'
import type { z } from 'zod'
import { isApiError } from '@/lib/api-client'

/** Mensaje en español de un error (ApiError trae el mensaje de la API). */
export function errorMessage(e: unknown, fallback = 'Ocurrió un error inesperado'): string {
  if (e instanceof Error && e.message) return e.message
  return fallback
}

/** ¿El error es "integración no configurada" (503)? */
export function isNotConfigured(e: unknown): boolean {
  return (
    isApiError(e) &&
    (e.code === 'INTEGRATION_NOT_CONFIGURED' ||
      e.code === 'SERVICE_UNAVAILABLE' ||
      e.status === 503)
  )
}

/**
 * Lleva los `details` de un 400 VALIDATION_ERROR de la API a los campos del formulario.
 * Devuelve true si marcó algún campo.
 */
export function applyApiFieldErrors<T extends FieldValues>(
  e: unknown,
  setError: UseFormSetError<T>,
  fields: readonly string[],
): boolean {
  if (!isApiError(e) || e.code !== 'VALIDATION_ERROR' || !Array.isArray(e.details)) return false
  let applied = false
  for (const issue of e.details as { path?: unknown[]; message?: string }[]) {
    const key = issue.path?.map(String).join('.')
    if (key && fields.includes(key)) {
      setError(key as Path<T>, { type: 'server', message: issue.message ?? 'Valor inválido' })
      applied = true
    }
  }
  return applied
}

/** Mensaje en español para un issue de Zod (los contratos traen la mayoría ya en español). */
export function issueMessage(issue: z.core.$ZodIssue): string {
  const msg = issue.message
  if (!/^(Invalid|Too|Expected|Required)/.test(msg)) return msg
  if (issue.code === 'too_small' && 'minimum' in issue) {
    return issue.origin === 'string'
      ? `Mínimo ${String(issue.minimum)} caracteres`
      : `Debe ser al menos ${String(issue.minimum)}`
  }
  if (issue.code === 'too_big' && 'maximum' in issue) {
    return issue.origin === 'string'
      ? `Máximo ${String(issue.maximum)} caracteres`
      : `Debe ser como máximo ${String(issue.maximum)}`
  }
  if (issue.code === 'invalid_type') return 'Campo obligatorio'
  return 'Valor inválido'
}

/** Pasa los issues de un `safeParse` fallido a un `superRefine` (con mensajes en español). */
export function forwardIssues(
  ctx: z.RefinementCtx,
  result: { success: boolean; error?: { issues: z.core.$ZodIssue[] } },
) {
  if (result.success || !result.error) return
  for (const issue of result.error.issues) {
    ctx.addIssue({
      code: 'custom',
      path: issue.path.filter((p): p is string | number => typeof p !== 'symbol'),
      message: issueMessage(issue),
    })
  }
}
