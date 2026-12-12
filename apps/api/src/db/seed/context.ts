import type { Tx } from '../client'
import type { SeedTenant } from './data'

/** Lo que comparten los pasos de la siembra de un tenant. */
export interface SeedCtx {
  tx: Tx
  t: SeedTenant
  tenantId: string
  /** Fecha base fija por ejecución (ms). */
  base: number
  /** Id determinista dentro del tenant (`<tenant>:<clave>`). */
  id: (key: string) => string
}

const DAY = 86_400_000
const HOUR = 3_600_000

/** Fecha relativa a `base` (fija por ejecución) en días/horas. */
export function at(base: number, days: number, hours = 0): Date {
  return new Date(base + days * DAY + hours * HOUR)
}

export const pad5 = (n: number) => String(n).padStart(5, '0')
