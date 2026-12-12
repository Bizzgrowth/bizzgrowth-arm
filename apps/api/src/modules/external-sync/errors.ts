import type { ExternalSyncProvider } from '@inmobiliaria/contracts'
import { UpstreamError } from '../../integrations/http'

/*
 * Motivo de un fallo para el panel: texto PROPIO en español según el tipo de error. Nunca la
 * respuesta del proveedor (puede traer datos o eco de la petición) ni la URL (Wasi lleva el
 * token en la query string).
 */

const NAMES = { wasi: 'Wasi', notion: 'Notion' } as const

export interface SyncFailure {
  message: string
  /** Falla transitoria: el trabajo se reintenta. */
  retryable: boolean
}

function statusOf(err: unknown): number | null {
  if (err instanceof UpstreamError) return err.status
  if (err && typeof err === 'object' && 'status' in err && typeof err.status === 'number') {
    return err.status
  }
  // Notion: tiempo de espera agotado / sin respuesta (sin estado HTTP).
  if (err && typeof err === 'object' && 'code' in err) {
    const code = String(err.code)
    if (code === 'notionhq_client_request_timeout' || code === 'ECONNREFUSED') return 0
  }
  return null
}

export function describeSyncError(provider: ExternalSyncProvider, err: unknown): SyncFailure {
  const name = NAMES[provider]
  const status = statusOf(err)
  if (status === 401 || status === 403) {
    return {
      message: `${name} rechazó las credenciales: revisa la configuración de la integración`,
      retryable: false,
    }
  }
  if (status === 404) {
    return {
      message:
        provider === 'notion'
          ? 'Notion no encontró la base o la página: compártela con la integración'
          : 'Wasi no encontró el inmueble: vuelve a publicarlo',
      retryable: false,
    }
  }
  if (status === 0 || status === 429 || (status !== null && status >= 500)) {
    return { message: `${name} no respondió; se reintentará`, retryable: true }
  }
  if (status !== null && status >= 400) {
    return {
      message:
        provider === 'notion'
          ? 'Notion rechazó los datos: revisa que las columnas de las bases coincidan con el mapeo'
          : 'Wasi rechazó los datos: revisa los ids de catálogo (país, región, ciudad y tipo)',
      retryable: false,
    }
  }
  return { message: `No se pudo sincronizar con ${name}`, retryable: false }
}
