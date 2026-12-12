import { z } from 'zod'

export const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.string(),
  /** Solo en entornos internos: la ruta pública NO expone versión ni tiempo activo. */
  version: z.string().optional(),
  uptimeSeconds: z.number().nonnegative().optional(),
  checks: z.object({
    db: z.enum(['ok', 'error']),
    /** Cola pg-boss (API: latido de los jobs). Ausente mientras arranca. */
    jobs: z.enum(['ok', 'error', 'disabled']).optional(),
    /**
     * Redis, solo si está configurado: `degradado` = no responde y la API usa el respaldo
     * en PostgreSQL (sigue limitando; no cuenta como caída del servicio).
     */
    redis: z.enum(['ok', 'degradado']).optional(),
  }),
})

export type Health = z.infer<typeof healthSchema>
