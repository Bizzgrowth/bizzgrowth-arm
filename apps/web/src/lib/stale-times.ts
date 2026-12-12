const SECOND = 1000
const MINUTE = 60 * SECOND

/**
 * Tiempos de frescura por dominio (plan v2). Úsalos en cada `queryOptions` del dominio:
 * `staleTime: STALE_TIMES.properties`.
 */
export const STALE_TIMES = {
  default: 30 * SECOND,
  session: 5 * MINUTE,
  properties: 5 * MINUTE,
  owners: 5 * MINUTE,
  leads: 1 * MINUTE,
  appointments: 1 * MINUTE,
  /** La agenda siempre fresca (lo que se cambia aplica al instante). */
  agenda: 0,
  /** Escalaciones: siempre frescas (además llegan por SSE). */
  escalations: 0,
  users: 30 * MINUTE,
  tenantSettings: 60 * MINUTE,
  billing: 5 * MINUTE,
  dashboard: 1 * MINUTE,
  // Público (portal y catálogo): lo vendido o inactivo no debe verse más de 60 s.
  publicCatalog: 30 * 1000,
} as const
