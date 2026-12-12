import { API_BASE } from '@/lib/env'

/**
 * URL de la foto guardada del contacto para el navegador (la API la da relativa a `/api`:
 * `/v1/inbox/:id/avatar?v=…` en la Bandeja, `/v1/leads/:id/avatar?v=…` en Leads).
 */
export function avatarSrc(url: string | null | undefined): string | null {
  if (!url) return null
  return url.startsWith('/v1/') ? `${API_BASE}${url}` : url
}

/** La grande (≤ 640 px) de la misma foto: misma URL con `size=full` (visor en grande). */
export function fullAvatarUrl(url: string | null | undefined): string | null {
  if (!url) return null
  return url.includes('size=full') ? url : url.replace('?', '?size=full&')
}
