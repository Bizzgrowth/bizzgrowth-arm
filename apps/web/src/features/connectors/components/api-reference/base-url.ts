import { API_BASE } from '@/lib/env'

/**
 * URL base de la API pública vista desde este navegador (`<origen>/api`). En producción es
 * `https://arm.example.com/api` (`PUBLIC_API_PRODUCTION_URL` de contracts).
 */
export function apiBaseUrl(): string {
  return new URL(API_BASE, window.location.origin).toString().replace(/\/$/, '')
}
