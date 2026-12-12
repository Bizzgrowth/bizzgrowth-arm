import { API_BASE } from '@/lib/env'

/** URL de una vista previa privada (ruta relativa a la API → con el prefijo del cliente). */
export const previewSrc = (path: string | null | undefined) =>
  path ? `${API_BASE}${path.startsWith('/') ? path : `/${path}`}` : null
