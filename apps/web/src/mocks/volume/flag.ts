/*
 * Modo "volumen grande" de los mocks: miles de registros para medir el rendimiento del
 * panel y del portal. Se activa abriendo cualquier página con `?mockVolume=large` (queda en la
 * pestaña hasta `?mockVolume=off`). Solo existe con `VITE_USE_MOCKS=true` en desarrollo.
 */

const KEY = 'inmo-mock-volume'

/** Cantidades del modo grande (lo que pide la medición de). */
export const LARGE_VOLUME = {
  leads: 5000,
  properties: 5000,
  owners: 1500,
  escalations: 2000,
  /** Mensajes de la conversación del primer lead. */
  messages: 2000,
  /** Mensajes entrantes del monitor (≈ 7 pasos cada uno). */
  monitorMessages: 500,
  portalProperties: 5000,
} as const

function readUrlFlag(): void {
  try {
    const value = new URLSearchParams(window.location.search).get('mockVolume')
    if (value === 'large') sessionStorage.setItem(KEY, 'large')
    if (value === 'off') sessionStorage.removeItem(KEY)
  } catch {
    // Sin sessionStorage (modo privado estricto): sin volumen grande.
  }
}

let cached: boolean | undefined

/** ¿Generar el volumen grande? Se decide una vez por carga de página. */
export function isLargeVolume(): boolean {
  if (cached !== undefined) return cached
  if (typeof window === 'undefined') {
    cached = false
    return cached
  }
  readUrlFlag()
  try {
    cached = sessionStorage.getItem(KEY) === 'large'
  } catch {
    cached = false
  }
  return cached
}
