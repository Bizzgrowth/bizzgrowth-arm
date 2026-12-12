/** Base de la API vista desde el navegador: en dev la proxea Vite y en prod Caddy, ambos bajo `/api`. */
export const API_BASE = '/api'

/** Mocks de MSW: solo en `vite` (dev) y si se piden explícitamente. */
export const USE_MOCKS = import.meta.env.DEV && import.meta.env.VITE_USE_MOCKS === 'true'
