/** Error de PostgreSQL tal como lo entrega postgres.js (Drizzle lo envuelve en `cause`). */
export interface PgError {
  code: string
  message: string
  constraint_name?: string
  detail?: string
}

function isPgError(value: unknown): value is PgError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  )
}

/** Busca el error de PostgreSQL en la cadena de `cause` (máx. 5 niveles). */
export function pgErrorOf(err: unknown): PgError | undefined {
  let current: unknown = err
  for (let i = 0; i < 5 && current; i++) {
    if (isPgError(current) && /^[0-9A-Z]{5}$/.test(current.code)) return current
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

export const PG = {
  uniqueViolation: '23505',
  /** EXCLUDE ("un cupo, una cita" por asesor y por inmueble). */
  exclusionViolation: '23P01',
  /**
   * Dos INSERT al mismo cupo en el mismo instante: el chequeo del EXCLUDE de cada uno espera la
   * fila sin confirmar del otro y PostgreSQL cancela uno (40P01) en vez de dar 23P01.
   */
  deadlockDetected: '40P01',
  checkViolation: '23514',
  foreignKeyViolation: '23503',
  insufficientPrivilege: '42501',
  readOnlyTransaction: '25006',
  queryCanceled: '57014',
} as const
